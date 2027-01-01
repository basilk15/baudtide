import { describe, expect, it } from 'vitest';
import { previewMatches } from './previewSearch';

describe('saved log preview search', () => {
  it('matches literal text at original offsets with native ASCII case rules', () => {
    const text = 'İ🌡️ [A.*] [a.*] É';
    expect([...previewMatches(text, '[a.*]', false)]).toEqual([text.indexOf('[A'), text.indexOf('[a')]);
    expect([...previewMatches(text, '[a.*]', true)]).toEqual([text.indexOf('[a')]);
    expect(previewMatches(text, 'é', false)).toHaveLength(0);
    expect(previewMatches(text, '', false)).toHaveLength(0);
    expect(previewMatches('', 'a', false)).toHaveLength(0);
  });

  it('retains overlapping matches and falls back through repeated prefixes', () => {
    expect([...previewMatches('abABABaBac', 'ababac', false)]).toEqual([4]);
    expect([...previewMatches('abAbAbA', 'aba', false)]).toEqual([0, 2, 4]);
    const dense = previewMatches('a'.repeat(1_000_000), 'a'.repeat(256), true);
    expect(dense.length).toBe(999_745);
    expect(dense[dense.length - 1]).toBe(999_744);
  });
});
