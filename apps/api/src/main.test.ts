import { describe, expect, it } from 'vitest';
import { apps, members, tasks } from './data';

describe('prototype seed', () => {
  it('contains all three roles', () => expect(new Set(members.map((m) => m.role)).size).toBe(3));
  it('contains the three initial apps', () => expect(apps.map((a) => a.id)).toEqual(['image-ai','chat-helper','lead-ai']));
  it('contains both task flows', () => expect(new Set(tasks.map((t) => t.requiresApproval))).toEqual(new Set([false, true])));
});
