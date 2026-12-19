import copy
import math
import unittest
from relative_profile import (Chord, ROAD, TIFF, SOURCE, M_PER_FT as M, read_spans, relative_rows,
                              evaluate, compare_offsets, relation, counts)
from relative_checkpoints import stats


def fixture(zs, shift=0., width=100):
    spans = []
    for i, z in enumerate(zs):
        a, b = i*width*M, (i+1)*width*M
        known = z is not None
        row = dict(startM=a, endM=b, touchedCellCount=1,
                   status='raw-pixels' if known else 'unknown',
                   rawCellMinZ=shift+z*M if known else None, rawCellMaxZ=shift+z*M if known else None)
        spans.append(dict(startGridM=a, endGridM=b, a=row, support='a-only' if known else 'neither'))
    return dict(roadId=ROAD, assets=[dict(sourceId=SOURCE,asset=dict(sha256=TIFF))],
                mosaicCreated=False, intervalCount=len(spans), spans=spans,
                lengthGridM=spans[-1]['endGridM'], nominalGridEndpoints=[[0,0],[spans[-1]['endGridM'],0]])


class RelativeTests(unittest.TestCase):
    def test_common_vertical_offset_cancels(self):
        a,b = [evaluate(fixture([0,.25,1,2,1,0,-.25,-1],shift)) for shift in (0,1000)]
        self.assertGreater(len(a['rays']),0)
        for key in ('profile','rays'):
            for x,y in zip(a[key],b[key],strict=True):
                for k in ('lowFt','highFt'):
                    self.assertAlmostEqual(x[k],y[k],places=9)
        self.assertEqual(a['summary']['sensitivity'],b['summary']['sensitivity'])
        self.assertFalse(a['absoluteElevationRequired'])
        self.assertFalse(a['visibilityAssessmentAuthorized'])

    def test_flat_single_allowance_and_tangency(self):
        c = Chord(read_spans(fixture([100]*8)))
        for d in ('forward','reverse'):
            ray = c.ray(d,0,645,.5)
            self.assertAlmostEqual(ray['lowFt'],1.5)
            self.assertAlmostEqual(ray['highFt'],2.5)
            self.assertEqual(c.ray(d,0,645,2.)['relation'],'includes-zero')
            self.assertEqual(c.ray(d,0,645,2.,target=3.5)['relation'],'positive')

    def test_crest_and_direction(self):
        c = Chord(read_spans(fixture([0,4,0,0,0])))
        a = c.ray('forward',0,500,.1)
        b = c.ray('reverse',0,500,.1)
        self.assertEqual(a['relation'],'negative')
        self.assertAlmostEqual(a['baseLowFt'],3.5-1.5*.4-4)
        self.assertAlmostEqual(b['baseHighFt'],3.5-1.5*.8-4)
        self.assertLess(b['lowFt'],a['lowFt'])

    def test_gaps_propagate_without_splicing(self):
        data = fixture([0,0,None,0,0,0,0])
        c = Chord(read_spans(data))
        for x in (0,100,300):
            self.assertEqual(c.ray('forward',x,250,.5)['relation'],'missing')
        self.assertEqual(c.ray('forward',400,250,.5)['relation'],'positive')
        self.assertIsNone(relative_rows(read_spans(data))[2]['lowFt'])
        data['spans'][2]['support']='b-only'
        self.assertIsNone(read_spans(data)[2][2])
        self.assertTrue(all(r['lowFt'] is None for r in relative_rows(read_spans(fixture([None,1,2])))))

    def test_reference_and_cell_width(self):
        q = fixture([0,2,0])
        q['spans'][0]['a']['rawCellMaxZ']=.5*M
        rows=relative_rows(read_spans(q))
        self.assertAlmostEqual(rows[1]['lowFt'],1.5)
        self.assertAlmostEqual(rows[1]['highFt'],2.)
        # Uncertainty of display origin is not added again to the ray.
        ray=Chord(read_spans(q)).ray('forward',0,300,.5,eye=3.5,target=3.5)
        self.assertAlmostEqual(ray['lowFt'],1.)
        self.assertAlmostEqual(ray['highFt'],2.+1/6)

    def test_invalid_profile_and_inputs(self):
        for field,val in [('roadId','other'), ('mosaicCreated',True), ('intervalCount',1),
                          ('lengthGridM',0),('lengthGridM',math.nan)]:
            q=fixture([0,0,0])
            q[field]=val
            with self.assertRaises(ValueError):
                read_spans(q)
        for key,value in [('rawCellMinZ',1.),('startM',1),('rawCellMaxZ',math.nan)]:
            q=fixture([0,0,0])
            q['spans'][0]['a'][key]=value
            with self.assertRaises(ValueError):
                read_spans(q)
        c=Chord(read_spans(fixture([0,0,0])))
        for bad in [('east',0,250,1),('forward',0,301,1),('forward',0,250,-1),('reverse',0,1,math.inf)]:
            with self.assertRaises(ValueError):
                c.ray(*bad)
        self.assertEqual(relation(-1,0),'includes-zero')
        self.assertEqual(relation(0,1),'includes-zero')

    def test_offset_envelope_and_missing(self):
        r=evaluate(fixture([0]*8))
        tests={i:copy.deepcopy(r) for i in (-4,-2,0,2,4)}
        tests[-2]['rays'][0]['baseLowFt']=-1
        self.assertEqual(counts(compare_offsets(tests)['rays'],.5)['includes-zero'],1)
        tests[4]['rays'][1]['baseLowFt']=None
        self.assertEqual(counts(compare_offsets(tests)['rays'],.5)['missing'],1)
        tests[2]['rays'].reverse()
        with self.assertRaises(ValueError):
            compare_offsets(tests)

    def test_unbroken_chord_and_missing_origin(self):
        for cells in ([], [(0,1,0,0),(2,4,0,0)], [(0,1,0,None)], [(0,2,0,0),(1,4,0,0)]):
            with self.assertRaises(ValueError):
                Chord(cells)
        t=evaluate(fixture([None,0,0,0,0]))
        self.assertFalse(t['summary']['originAvailable'])
        self.assertEqual(t['summary']['knownRawIntervals'],4)
        self.assertEqual(t['summary']['knownRelativeIntervals'],0)
        self.assertEqual(t['summary']['endChangeWithAllowanceFt'],[None,None])

    def test_published_residual_pairing(self):
        ps = {k:('NVA',x,0.,0.,z,z) for k,x,z in [('a',0,.1),('b',1,.2),('c',251,.1),
                                                     ('d',251.2,.1),('e',1000,.3)]}
        t=stats(ps)
        self.assertEqual(t['shortPairs'],2)
        self.assertEqual(t['excludedBelowOneMetre'],[['c','d']])
        self.assertAlmostEqual(t['maximumFt'],.1/M)
        self.assertFalse(t['accuracyVerifiedForRoad'])


if __name__ == '__main__':
    unittest.main()
