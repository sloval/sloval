import { describe, expect, it } from 'vitest';
import { element, serialize, XmlWriteError } from './writer.ts';

describe('serialize', () => {
  it('writes tabs, line breaks and carriage returns in attributes as character references', () => {
    expect(serialize(element('a', { name: 'one\ttwo\nthree\rfour' }))).toContain('<a name="one&#9;two&#10;three&#13;four"/>');
  });

  it('keeps line breaks in text and writes carriage returns as character references', () => {
    expect(serialize(element('a', {}, 'one\r\ntwo'))).toContain('<a>one&#13;\ntwo</a>');
  });

  it('names the character XML cannot represent, not the text around it', () => {
    expect(() => serialize(element('a', {}, 'secret\u0001text'))).toThrow(new XmlWriteError('Text contains U+0001, a character that XML cannot represent.'));
  });
});
