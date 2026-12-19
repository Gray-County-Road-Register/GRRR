import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { snapshot } from './dashboard-data.mjs';

const html = readFileSync(new URL('safety-dashboard.html', import.meta.url), 'utf8');
const embedded = html.match(/id="snapshot">([^<]*)<\/script>/)[1];
const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));

function page() {
  // Exercise the offline script and its change listeners without network or DOM packages.
  const control = () => ({
    style: {},
    addEventListener(event, fn) { this[event] = fn; },
  });
  const ids = Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(m => [m[1], control()]));
  ids.snapshot.textContent = embedded;
  ids.period.value = 'jul-sep';
  ids.period.selectedOptions = [{ textContent: 'July–September' }];
  ids.crop.value = 'broad';
  ids.volume.value = '1';
  const groups = [...html.matchAll(/name="group" value="([^"]+)"/g)].map(m => ({...control(), value: m[1]}));
  let selected = groups[0];
  runInNewContext(script, { document: {
    getElementById: id => ids[id], querySelector: () => selected, querySelectorAll: () => groups,
  } });
  return { ids, groups, select(group) { selected = group; group.change(); } };
}

test('dashboard matches reviewed reference subsets and has local dependencies only', () => {
  assert.deepEqual(JSON.parse(embedded), snapshot());
  assert.doesNotMatch(html, /fetch\(|https?:|<script[^>]*src=/);
  assert.match(html, /href="seasonal-visibility.html"/);
  for (const [, link] of html.matchAll(/href="([^"]+)"/g)) {
    assert.ok(existsSync(new URL(link, import.meta.url)), link);
  }
});

test('all 12 county views preserve counts, calendar denominators, interval bounds and scale', () => {
  const { ids, groups, select } = page();
  const summary = read('season-reference.json').summary;
  assert.equal(groups.length, 3);
  assert.equal(ids.ratio.textContent, '1.192×');
  for (const group of groups) {
    select(group);
    assert.ok(ids.scope.textContent.includes(group.value === 'all' ? 'All county' :
      group.value === 'intersection' ? 'flag set' : 'flag unset'));
    for (const [key, {window, remainder}] of Object.entries(summary.windows)) {
      assert.ok(html.includes('value="' + key + '"'));
      ids.period.value = key;
      ids.period.change();
      for (const [id, period] of [['window', window], ['rest', remainder]]) {
        const count = period.counts[group.value];
        assert.ok(Number.isInteger(count) && count >= 10);
        assert.equal(ids[id+'Rate'].textContent, (count / period.days * 100).toFixed(2));
        assert.equal(ids[id+'Raw'].textContent, count+' reports over '+period.days.toLocaleString('en-US')+' days');
      }
      const {reportRatio, approxPoisson95:[lo, hi]} = summary.contrasts[key][group.value];
      assert.equal(ids.ratio.textContent, reportRatio.toFixed(3)+'×');
      assert.equal(ids.bounds.textContent, 'Approximate 95% interval from '+lo.toFixed(4)+' to '+hi.toFixed(4));
      const left = parseFloat(ids.range.style.left);
      const right = left + parseFloat(ids.range.style.width);
      const dot = parseFloat(ids.dot.style.left);
      assert.ok(left >= 0 && left < dot && dot < right && right <= 100);
      assert.ok(left < 100/3 && right > 100/3);
    }
  }
});

test('crop sampling changes matched pairs independently of county and terrain results', () => {
  const {ids, groups, select} = page();
  const reference = read('rotation-reference.json');
  select(groups[1]);
  for (const [sample, ref] of [['corners', reference.cornerComparison], ['broad', reference]]) {
    ids.crop.value = sample;
    ids.crop.change();
    const {higher, lower} = ref.aggregate.pooled;
    assert.deepEqual([ids.summerHi, ids.summerLo, ids.otherHi, ids.otherLo].map(el => el.textContent),
      [higher.summer, lower.summer, higher.other, lower.other]);
    assert.ok(ids.pairs.textContent.includes(ref.design.primary.eligiblePairs.toLocaleString('en-US')));
    assert.equal(ids.ratio.textContent, '0.992×');
    assert.equal(ids.stable.textContent, 0);
    assert.equal(ids.changed.textContent, 4);
  }
});

test('traffic scenarios stay hypothetical and separate from measured frequencies', () => {
  const { ids, groups, select } = page();
  ids.volume.value = '1.2';
  ids.volume.change();
  assert.ok(ids.scenario.textContent.includes('0.9934×'));
  assert.ok(ids.scenario.textContent.includes('0.7416–1.3306'));
  assert.equal(ids.ratio.textContent, '1.192×');
  assert.equal(ids.traffic.hidden, false);
  select(groups[1]);
  assert.equal(ids.traffic.hidden, true);
  assert.ok(ids.geometry.textContent.includes('604 of 955'));
  assert.ok(ids.timing.textContent.includes('277 of these pairs'));
  ids.crop.value = 'corners';
  ids.crop.change();
  assert.ok(ids.timing.textContent.includes('298 of these pairs'));
});
