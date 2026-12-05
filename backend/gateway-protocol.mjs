// Shared signed ingress protocol. No secrets stored in source or browser.
const encoder=new TextEncoder();
export const MAX_BODY=720000;
export const origin="https://gray-county-road-register.github.io";
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,"0")).join("");
const validHex=(x,n)=>typeof x==="string"&&x.length===n&&/^[0-9a-f]+$/.test(x);
export async function sha256(bytes){return hex(await crypto.subtle.digest("SHA-256",bytes));}
async function hmacKey(secret){if(!validHex(secret,64))throw Error("Gateway not configured");return crypto.subtle.importKey("raw",Uint8Array.from(secret.match(/../g),x=>parseInt(x,16)),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);}
export async function sign(secret,value){return hex(await crypto.subtle.sign("HMAC",await hmacKey(secret),encoder.encode(value)));}
export async function verify(secret,value,signature){if(!validHex(signature,64))return false;return crypto.subtle.verify("HMAC",await hmacKey(secret),Uint8Array.from(signature.match(/../g),x=>parseInt(x,16)),encoder.encode(value));}
export function networkKey(ip){
 if(typeof ip!=="string"||ip.length>45)return null;
 const v4=s=>{const parts=s.split(".");return parts.length===4&&parts.every(x=>/^\d{1,3}$/.test(x)&&Number(x)<=255)?parts.map(Number).join("."):null;};
 if(!ip.includes(":"))return v4(ip);
 // Normalize IPv6, including IPv4-mapped IPv6, then group at /64.
 let s=ip.toLowerCase();if(s.includes(".")){const end=s.lastIndexOf(":");const tail=v4(s.slice(end+1));if(!tail)return null;const a=tail.split(".").map(Number);s=s.slice(0,end+1)+((a[0]<<8)|a[1]).toString(16)+":"+((a[2]<<8)|a[3]).toString(16);}
 if(!/^[0-9a-f:]+$/.test(s)||s.includes(":::"))return null;
 const parts=s.split("::");if(parts.length>2)return null;
 const left=parts[0]?parts[0].split(":"):[],right=parts.length===2&&parts[1]?parts[1].split(":"):[];
 if([...left,...right].some(x=>!/^[0-9a-f]{1,4}$/.test(x)))return null;
 if(parts.length===1&&left.length!==8||parts.length===2&&left.length+right.length>=8)return null;
 const words=parts.length===1?left:[...left,...Array(8-left.length-right.length).fill("0"),...right];const n=words.map(x=>parseInt(x,16));
 if(n.slice(0,5).every(x=>x===0)&&n[5]===65535)return [n[6]>>8,n[6]&255,n[7]>>8,n[7]&255].join(".");
 return n.slice(0,4).map(x=>x.toString(16)).join(":")+"::/64";
}
export function envelope(ts,nonce,network,digest){return "GRRR-INGRESS-V1\n"+ts+"\n"+nonce+"\n"+network+"\n"+digest;}
export async function readBounded(req,max=MAX_BODY){
 const claimed=req.headers.get("Content-Length");if(claimed&&(!/^\d+$/.test(claimed)||Number(claimed)>max))throw Error("body_too_large");
 const reader=req.body?.getReader();if(!reader)throw Error("invalid_body");
 const chunks=[];let n=0;try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>max){await reader.cancel();throw Error("body_too_large");}chunks.push(value);}}finally{reader.releaseLock();}
 const out=new Uint8Array(n);let offset=0;for(const chunk of chunks){out.set(chunk,offset);offset+=chunk.length;}return out;
}
export async function checkEnvelope(req,secret,now=Date.now()){
 const ts=req.headers.get("x-grrr-ts"),nonce=req.headers.get("x-grrr-nonce"),network=req.headers.get("x-grrr-network"),digest=req.headers.get("x-grrr-digest"),signature=req.headers.get("x-grrr-signature");
 if(!ts||!/^\d{13}$/.test(ts)||Math.abs(now-Number(ts))>60000||!validHex(nonce,32)||!validHex(network,64)||!validHex(digest,64)||!validHex(signature,64))return null;
 if(!await verify(secret,envelope(ts,nonce,network,digest),signature))return null;
 return {ts,nonce,network,digest};
}
