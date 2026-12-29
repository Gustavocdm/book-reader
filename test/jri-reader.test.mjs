import test from 'node:test';
import assert from 'node:assert/strict';
import { appendJriText, reflowPageAt } from '../src/jri-reader.mjs';

test('positions source markers on the reflowed page containing their start', () => {
  assert.equal(reflowPageAt(0, 372, 8), 1);
  assert.equal(reflowPageAt(371.5, 372, 8), 1);
  assert.equal(reflowPageAt(372, 372, 8), 2);
  assert.equal(reflowPageAt(1488, 372, 8), 5);
  assert.equal(reflowPageAt(99999, 372, 8), 8);
});

test('renders JRI font runs as safe styled spans and reads older plain-text blocks', () => {
  const document = {
    createTextNode: (text) => ({ textContent: text }),
    createElement: (tagName) => ({
      tagName, textContent: '', style: {},
      append() { throw new Error('Unexpected nested node'); }
    })
  };
  const container = { children: [], append(node) { this.children.push(node); } };
  appendJriText(container, {
    text: 'Text bold and italic',
    runs: [
      { text: 'Text ' },
      { text: 'bold', bold: true, family: 'sans-serif' },
      { text: ' and ' },
      { text: 'italic', italic: true }
    ]
  }, document);
  assert.deepEqual(container.children.map((child) => child.textContent), ['Text ', 'bold', ' and ', 'italic']);
  assert.equal(container.children[1].style.fontWeight, '700');
  assert.equal(container.children[1].style.fontFamily, 'sans-serif');
  assert.equal(container.children[3].style.fontStyle, 'italic');
  appendJriText(container, { text: '<script>plain text</script>' }, document);
  assert.equal(container.children.at(-1).textContent, '<script>plain text</script>');
});
