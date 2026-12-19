// Reproducible discrete screening of directed plan-view lines against a 1 m DEM.
use std::{collections::HashMap,io::{Write,BufWriter},ffi::{CString,c_void},fs::{File,read_to_string},ptr::null_mut};
type P=(f64,f64);
const FT:f64=0.3048;
const RANGE:[u32;4]=[250,360,495,645];
fn sub(a:P,b:P)->P{(a.0-b.0,a.1-b.1)}
fn plus(a:P,b:P)->P{(a.0+b.0,a.1+b.1)}
fn mul(a:P,x:f64)->P{(a.0*x,a.1*x)}
fn hyp(a:P)->f64{a.0.hypot(a.1)}
fn xy(a:P,b:P,t:f64)->P{plus(a,mul(sub(b,a),t))}
fn f(a:&str)->f64{a.parse().unwrap()}
type Handle=*mut c_void;
#[link(name="gdal")]
extern "C"{
 fn GDALAllRegister();
 fn GDALOpen(n:*const i8,r:i32)->Handle;
 fn GDALGetRasterBand(h:Handle,b:i32)->Handle;
 fn GDALRasterIO(b:Handle,r:i32,x:i32,y:i32,w:i32,h:i32,d:Handle,ow:i32,oh:i32,dt:i32,ps:i32,ls:i32)->i32;
 fn GDALClose(ds:Handle);
 fn GDALSetCacheMax64(x:i64);
}
struct Grid {origin:P,ds:Handle,band:Handle,cache:HashMap<(i32,i32),Vec<f32>>}
impl Grid{
 fn open(p:&str,x:f64,y:f64)->Self{
 let path=CString::new(p).unwrap();unsafe{
 let ds=GDALOpen(path.as_ptr(),0);assert!(ds!=null_mut());
 let band=GDALGetRasterBand(ds,1);assert!(band!=null_mut());
 Self{origin:(x,y),ds,band,cache:HashMap::new()}
 }}
 fn px(&self,a:P)->P{(a.0-self.origin.0,self.origin.1-a.1)}
 fn z(&mut self,x:i32,y:i32)->Option<f64>{
 if !(0..10012).contains(&x)||!(0..10012).contains(&y){return None}
 let (i,j)=(x/256*256,y/256*256);let w=256.min(10012-i);let h=256.min(10012-j);
 if self.cache.len()>48{self.cache.clear()}
 let band=self.band;
 let arr=self.cache.entry((i,j)).or_insert_with(||{
 let mut a=vec![0f32;(w*h) as usize];
 assert_eq!(unsafe{GDALRasterIO(band,0,i,j,w,h,a.as_mut_ptr() as Handle,w,h,6,0,0)},0);
 a});
 let z=arr[((y-j)*w+x-i) as usize] as f64;
 (z.is_finite()&&z!= -999999.).then_some(z/FT)
 }
}
impl Drop for Grid{fn drop(&mut self){if !self.ds.is_null(){unsafe{GDALClose(self.ds);}}}}
fn axis(a:f64,d:f64)->(f64,f64,i32){
 if d==0.{return(f64::INFINITY,f64::INFINITY,0)}
 if d>0.{((a.floor()+1.-a)/d,1./d,1)}else{((a.floor()-a)/d,-1./d,-1)}
}
#[derive(Clone,Copy,Debug)]
struct Case{obj:f64,car:f64,rise:f64,uo:f64,uv:f64}
fn trace(g:&mut Grid,a:P,b:P)->Option<Case>{
 let a=g.px(a);let b=g.px(b);let d=sub(b,a);
 if hyp(d)<0.01||[a.0,a.1,b.0,b.1].iter().any(|&v|(v-v.round()).abs()<1e-10){return None}
 let(mut x,mut y)=(a.0.floor() as i32,a.1.floor() as i32);
 let za=g.z(x,y)?;let zb=g.z(b.0.floor() as i32,b.1.floor() as i32)?;
 let (mut nx,dx,sx)=axis(a.0,d.0);let(mut ny,dy,sy)=axis(a.1,d.1);
 let mut q=Case{obj:2.,car:3.5,rise:zb-za,uo:1.,uv:0.};
 let mut t:f64=0.;
 for _ in 0..600{
  let u=nx.min(ny).min(1.);let z=g.z(x,y)?;
  let mut sample=|z:f64,t:f64|{
  let cv=(za-z)+3.5+t*(zb-za);let co=cv-1.5*t;
  if cv<q.car {q.car=cv;q.uv=t} if co<q.obj{q.obj=co;q.uo=t}
  };
  sample(z,t);sample(z,u);
  if u>=1.{return Some(q)}
  if (nx-ny).abs()<1e-12{sample(g.z(x+sx,y)?,u);sample(g.z(x,y+sy)?,u);x+=sx;y+=sy;nx+=dx;ny+=dy;}
  else if nx<ny{x+=sx;nx+=dx;}else{y+=sy;ny+=dy;}
  t=u
 }
 panic!("traversal limit")
}
fn screen(gs:&mut [Grid],a:P,b:P)->Result<(usize,[Case;5]),&'static str>{
 let d=sub(b,a);if hyp(d)<0.01{return Err("degenerate")}
 let n=mul((-d.1,d.0),1./hyp(d));
 let mut best=0.;let mut idx=None;
 for (i,g) in gs.iter().enumerate(){
 let (x,y)=g.px(a);let (u,v)=g.px(b);
 let margin=(x.min(u).min(10012.-x.max(u))-4.*n.0.abs()).min(y.min(v).min(10012.-y.max(v))-4.*n.1.abs());
 if margin>best {best=margin;idx=Some(i)}
 }
 let i=idx.ok_or("split_tile")?;let g=&mut gs[i];
 let mut out=[Case{car:0.,obj:0.,rise:0.,uo:0.,uv:0.};5];
 for (q,k) in out.iter_mut().zip([0.,-2.,2.,-4.,4.]){*q=trace(g,plus(a,mul(n,k)),plus(b,mul(n,k))).ok_or("cell_gap")?}
 Ok((i,out))
}
struct Road{id:String,points:Vec<P>,s:Vec<f64>,len:f64,gap:bool,dup:bool}
impl Road{
 fn at(&self,rev:bool,m:f64)->P{
 let z=if rev{self.len-m}else{m};
 if z<=0.{return self.points[0]}if z>=self.len{return *self.points.last().unwrap()}
 let j=self.s.partition_point(|&u|u<=z);
 xy(self.points[j-1],self.points[j],(z-self.s[j-1])/(self.s[j]-self.s[j-1]))
 }
}
fn readroads()->Vec<Road>{
 read_to_string("run/roads.tsv").unwrap().lines().map(|s|{
 let a:Vec<_>=s.split('\t').collect();let mut p=vec![];let mut lens=vec![0.];let mut len=0.;
 for w in a[3..].chunks_exact(2){let b=(f(w[0]),f(w[1]));if let Some(&v)=p.last(){len+=hyp(sub(b,v));lens.push(len)}p.push(b)}
 Road{id:a[0].into(),points:p,s:lens,len,gap:f(a[1])>1e-7,dup:a[2]=="1"}
 }).collect()
}
fn emit(w:&mut impl Write,gs:&mut[Grid],kind:&str,id:usize,from:usize,to:usize,rev:bool,sta:u32,dist:u32,a:P,b:P,gap:bool,dup:bool){
 write!(w,"{kind}\t{id}\t{from}\t{to}\t{}\t{sta}\t{dist}\t{:.3}\t{:.3}\t{:.3}\t{:.3}\t{}",rev as u8,a.0,a.1,b.0,b.1,dup as u8).unwrap();
 match if gap{Err("prior_gap")}else{screen(gs,a,b)}{
 Err(e)=>writeln!(w,"\t{e}").unwrap(),
 Ok((i,q))=>{
 write!(w,"\t{i}").unwrap();
 for c in q{write!(w,"\t{:.6}\t{:.6}\t{:.6}\t{:.6}\t{:.6}",c.rise,c.obj,c.car,c.uo,c.uv).unwrap()}
 writeln!(w).unwrap()
 }}
}
fn main(){
 unsafe{GDALAllRegister();GDALSetCacheMax64(192*1024*1024)}
 let mut gs:Vec<Grid>=read_to_string("run/grids.tsv").unwrap().lines().map(|s|{let v:Vec<_>=s.split('\t').collect();Grid::open(v[0],f(v[1]),f(v[2]))}).collect();
 let roads=readroads();let mut w=BufWriter::new(File::create("run/traces.tsv").unwrap());
 let mut ids=HashMap::new();
 for (i,r) in roads.iter().enumerate(){ids.insert(r.id.clone(),i);
 for rev in [false,true]{
 for dist in RANGE{
 for s in (0..).step_by(100).take_while(|s|((s+dist) as f64)*FT<=r.len){
 emit(&mut w,&mut gs,"R",i,i,i,rev,s,dist,r.at(rev,s as f64*FT),r.at(rev,(s+dist) as f64*FT),r.gap,r.dup)
 }}}
 if i%250==0 {eprintln!("{} segments",i)}
 }
 let mut skip=BufWriter::new(File::create("run/exclusions.tsv").unwrap());
 for (j,row) in read_to_string("run/nodes.tsv").unwrap().lines().enumerate(){
 let l:Vec<_>=row.split('\t').collect();
 let arms:Vec<_>=l[2..].iter().map(|x|{let (id,rev)=x.split_once('_').unwrap();(ids[id],rev=="end")}).collect();
 for &(i,rev) in &arms{let r=&roads[i];let o=r.at(rev,0.);
 for &(k,back) in &arms{if k==i{continue}let t=&roads[k];assert!(hyp(sub(o,t.at(back,0.)))<0.001);
 let a=r.at(rev,30.*FT);let h=sub(a,o);let v=sub(t.at(back,30.*FT),o);
 let c=(h.0*v.0+h.1*v.1)/(hyp(h)*hyp(v));
 for d in RANGE{
 let skipwhy=if !c.is_finite()||c.abs()>std::f64::consts::FRAC_1_SQRT_2{"angle"}else if r.len<30.*FT||t.len<(d as f64)*FT{"short_leg"}else{""};
 if !skipwhy.is_empty(){writeln!(skip,"{j}\t{i}\t{k}\t{d}\t{skipwhy}").unwrap();continue}
 emit(&mut w,&mut gs,"J",j,i,k,rev,30,d,a,t.at(back,d as f64*FT),r.gap||t.gap,l[1]=="1"||r.dup||t.dup)
 }
 }}
 }
}
