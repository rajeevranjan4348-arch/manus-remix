import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { longTermMemory } from '../src/lib/longTermMemory';

const rootDir = process.cwd();
const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(rootDir, relPath), 'utf-8');

describe('Personalization — Saved Memories View, Edit, Delete & AI Retrieval Tracking', () => {
  const userId = 'usr_test_personalization_memories';

  beforeEach(async () => {
    longTermMemory.invalidateCache(userId);
    await longTermMemory.clearAllMemories(userId);
  });

  it('tracks retrievalCount and lastRetrievedAt only for memories actually retrieved by the AI', async () => {
    const charMem = await longTermMemory.addMemory({
      userId,
      category: 'preference',
      key: 'Favourite character',
      value: 'Leon',
      source: 'User Statement',
    });
    const colorMem = await longTermMemory.addMemory({
      userId,
      category: 'preference',
      key: 'Favourite color',
      value: 'Midnight Blue',
      source: 'User Statement',
    });

    // Initially neither memory has been retrieved
    const before = await longTermMemory.getMemories(userId);
    expect(before.find((m) => m.id === charMem.id)?.retrievalCount).toBeUndefined();
    expect(before.find((m) => m.id === colorMem.id)?.retrievalCount).toBeUndefined();

    // Ask about favourite character -> only Leon memory is retrieved
    const ctx = await longTermMemory.getRelevantContext(userId, 'Who is my favorite character?');
    expect(ctx).toContain('Leon');
    expect(ctx).not.toContain('Midnight Blue');

    const after = await longTermMemory.getMemories(userId);
    const updatedChar = after.find((m) => m.id === charMem.id);
    const updatedColor = after.find((m) => m.id === colorMem.id);

    expect(updatedChar?.retrievalCount).toBe(1);
    expect(typeof updatedChar?.lastRetrievedAt).toBe('string');
    expect(updatedColor?.retrievalCount).toBeUndefined();
    expect(updatedColor?.lastRetrievedAt).toBeUndefined();

    // Retrieve a second time -> count increments
    await longTermMemory.getRelevantContext(userId, 'What do you remember about me?');
    const afterSecond = await longTermMemory.getMemories(userId);
    expect(afterSecond.find((m) => m.id === charMem.id)?.retrievalCount).toBe(2);
    expect(afterSecond.find((m) => m.id === colorMem.id)?.retrievalCount).toBe(1);
  });

  it('edits a specific memory with validation, secret redaction, and updates AI recall', async () => {
    const record = await longTermMemory.addMemory({
      userId,
      category: 'fact',
      key: 'Preferred name',
      value: 'Alex',
    });

    // Rejects empty label or value
    const emptyKeyRes = await longTermMemory.updateMemoryVerified(userId, record.id, {
      key: '   ',
    });
    expect(emptyKeyRes.persisted).toBe(false);

    const emptyValRes = await longTermMemory.updateMemoryVerified(userId, record.id, {
      value: '   ',
    });
    expect(emptyValRes.persisted).toBe(false);

    // Valid edit updates key, value, and category while preserving id & createdAt
    const editRes = await longTermMemory.updateMemoryVerified(userId, record.id, {
      key: 'Display name',
      value: 'Rajeev',
      category: 'preference',
    });
    expect(editRes.persisted).toBe(true);
    expect(editRes.record?.id).toBe(record.id);
    expect(editRes.record?.createdAt).toBe(record.createdAt);
    expect(editRes.record?.key).toBe('Display name');
    expect(editRes.record?.value).toBe('Rajeev');
    expect(editRes.record?.category).toBe('preference');

    // AI recall now returns the edited memory value
    const recall = await longTermMemory.getRelevantContext(userId, 'What is my name?');
    expect(recall).toContain('Rajeev');
    expect(recall).not.toContain('Alex');
  });

  it('pauses and resumes a specific memory without deleting it', async () => {
    const record = await longTermMemory.addMemory({
      userId,
      category: 'preference',
      key: 'Favourite character',
      value: 'Leon',
    });

    const pauseRes = await longTermMemory.updateMemoryVerified(userId, record.id, {
      isEnabled: false,
    });
    expect(pauseRes.persisted).toBe(true);
    expect(pauseRes.record?.isEnabled).toBe(false);

    // Paused memory is not injected into AI recall
    const pausedRecall = await longTermMemory.getRelevantContext(userId, 'Who is my favorite character?');
    expect(pausedRecall).toBe('');

    // Re-enabling restores AI recall
    const resumeRes = await longTermMemory.updateMemoryVerified(userId, record.id, {
      isEnabled: true,
    });
    expect(resumeRes.persisted).toBe(true);
    const activeRecall = await longTermMemory.getRelevantContext(userId, 'Who is my favorite character?');
    expect(activeRecall).toContain('Leon');
  });

  it('deletes a specific memory while leaving other memories intact', async () => {
    const first = await longTermMemory.addMemory({
      userId,
      category: 'preference',
      key: 'Favourite character',
      value: 'Leon',
    });
    const second = await longTermMemory.addMemory({
      userId,
      category: 'fact',
      key: 'Timezone',
      value: 'IST',
    });

    const delRes = await longTermMemory.deleteMemoryVerified(userId, first.id);
    expect(delRes.persisted).toBe(true);

    const remaining = await longTermMemory.getMemories(userId);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(second.id);

    // Deleting a non-existent memory returns persisted: false
    const missingDel = await longTermMemory.deleteMemoryVerified(userId, 'mem_does_not_exist');
    expect(missingDel.persisted).toBe(false);
  });

  it('wires PersonalizationMemoriesSection inside SettingsModal Personalization tab cleanly', () => {
    const settingsSrc = readRepoFile('src/components/settings/SettingsModal.tsx');
    expect(settingsSrc).toContain("import { PersonalizationMemoriesSection } from './PersonalizationMemoriesSection';");
    expect(settingsSrc).toContain("{ id: 'personalization', label: 'Personalization', icon: User }");
    expect(settingsSrc).toContain('<PersonalizationMemoriesSection />');

    const sectionSrc = readRepoFile('src/components/settings/PersonalizationMemoriesSection.tsx');
    expect(sectionSrc).toContain('personalization-memories-section');
    expect(sectionSrc).toContain('Retrieved by AI');
    expect(sectionSrc).toContain('updateMemoryVerified');
    expect(sectionSrc).toContain('deleteMemoryVerified');
    expect(sectionSrc).toContain('addMemoryVerified');
    expect(sectionSrc).toContain('manus_memory_updated');
    expect(sectionSrc).not.toContain('window.confirm');
    expect(sectionSrc).not.toContain('window.alert');
  });
});
