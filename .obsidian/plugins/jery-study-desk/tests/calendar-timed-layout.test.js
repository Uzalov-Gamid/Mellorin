const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const obsidian = Object.fromEntries(['Plugin','ItemView','MarkdownRenderChild','Modal'].map(name=>[name,class {}]));
const layout = vm.runInNewContext(fs.readFileSync(require.resolve('../main.js'), 'utf8') + '\nplaceWeekEvents',
  {module:{}, require:name=>name==='obsidian'?obsidian:require(name)});
const task = (id,start,end) => ({id,start,end});
const slots = events => Object.fromEntries(Array.from(layout(events), s=>[s.entry.id,[s.lane,s.lanes,s.span]]));

test('tasks take adjacent free lanes through their whole interval and release them at a shared end', () => {
  const events=[task('host',0,120), task('a',0,60), task('b',0,30), task('c',30,60),
    task('wide',60,90), task('next',120,150)];
  assert.deepEqual(slots(events), {host:[0,3,1], a:[1,3,1], b:[2,3,1], c:[2,3,1], wide:[1,3,2], next:[0,1,1]});
});

test('a calendar block keeps its own lane and limits expansion of tasks beside it', () => {
  const events=[task('host',0,120), task('a',0,40), {...task('block',0,100),children:[]}, task('b',40,120)];
  const result=Object.fromEntries(Array.from(layout(events), s=>[s.entry.id,s]));
  assert.equal(result.block.span,1);assert.equal(result.a.span,1);
  assert.equal(result.b.span,1);assert.equal(result.b.taskGroup,false);
});
