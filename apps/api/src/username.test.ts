import { describe, expect, it } from 'vitest';
import { normalizeUsername } from './username';

describe('normalizeUsername',()=>{
  it('removes normal and unicode whitespace while preserving symbols',()=>{
    expect(normalizeUsername(' li fei _01-! ')).toBe('lifei_01-!');
    expect(normalizeUsername('李\u3000飞\t01')).toBe('李飞01');
  });
});
