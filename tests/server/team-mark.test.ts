// A team's symbol on the Station map: an emoji (default 💬), or a picture or 3D model of its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { listProjects, projectData, withProject, workflows } from '../../server/store.ts';
import { cleanMark, isMark, markFile, removeMarkFile, setMarkFile, DEFAULT_MARK } from '../../server/teammark.ts';
import { createProject } from '../../server/projects.ts';
import { encodeBackup, packProject, restoreBackup } from '../../server/backup.ts';
import type { Team } from '../../shared/types.ts';

// a real 1×1 PNG
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const GLB = `data:application/octet-stream;base64,${Buffer.concat([Buffer.from('glTF'), Buffer.alloc(40)]).toString('base64')}`;
const team = (name: string): Team =>
  workflows.save({
    name,
    description: '',
    members: [],
    lead: null,
    steps: [],
    schedule: { type: 'none' },
    enabled: false,
  } as unknown as Team);
const bytes = (dataUrl: string) => Buffer.from(dataUrl.split(',')[1], 'base64');
const files = () => fs.readdirSync(path.join(projectData('team-marks')));

describe('cleanMark()', () => {
  it('keeps an emoji, and anything else becomes the default (empty)', () => {
    expect(DEFAULT_MARK).toBe('💬');
    expect(cleanMark('🎬')).toBe('🎬');
    expect(cleanMark('  🎧  ')).toBe('🎧');
    expect(cleanMark('👨‍💻')).toBe('👨‍💻'); // joined emoji count as one
    expect(cleanMark('@')).toBe('');
    expect(cleanMark('hello')).toBe('');
    expect(cleanMark('<script>')).toBe('');
    expect(cleanMark('🎬'.repeat(10))).toBe('');
    expect(cleanMark(42)).toBe('');
    expect(cleanMark(null)).toBe('');
  });
});

describe('a team picture or 3D model', () => {
  it('saves a picture and a model, one at a time, and says which it is', () => {
    const t = team('Mark one');
    const pic = setMarkFile(t.id, 'logo.png', PNG);
    expect(pic.markFile).toMatchObject({ kind: 'image', ext: 'png' });
    expect(markFile(pic)).toBe(path.join(projectData('team-marks'), `${t.id}.png`));
    const model = setMarkFile(t.id, 'ship.glb', GLB);
    expect(model.markFile).toMatchObject({ kind: 'model', ext: 'glb' });
    // the picture went when the model came
    expect(files().filter((f) => f.startsWith(t.id))).toEqual([`${t.id}.glb`]);
    expect(workflows.get(t.id)?.markFile?.kind).toBe('model');
  });

  it('checks the name and what is really in the file', () => {
    const t = team('Mark two');
    expect(() => setMarkFile(t.id, 'x.exe', PNG)).toThrow(/Pick a picture/);
    expect(() => setMarkFile(t.id, 'x.svg', 'data:image/svg+xml;base64,PHN2Zy8+')).toThrow(/Pick a picture/);
    // a "picture" that is really a script, and a "model" that is really text
    expect(() =>
      setMarkFile(t.id, 'x.png', `data:image/png;base64,${Buffer.from('<svg onload="x"/>').toString('base64')}`),
    ).toThrow(/isn't a real \.png/);
    expect(() => setMarkFile(t.id, 'x.glb', `data:;base64,${Buffer.from('plain words').toString('base64')}`)).toThrow(
      /isn't a real \.glb/,
    );
    expect(() => setMarkFile(t.id, 'x.png', 'not a data url')).toThrow(/read that file/);
    expect(() => setMarkFile('nope', 'x.png', PNG)).toThrow(/No such team/);
    expect(workflows.get(t.id)?.markFile ?? null).toBeNull();
  });

  it('refuses a picture over 3 MB and a model over 15 MB', () => {
    const t = team('Mark three');
    const bigPng = Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.alloc(3 * 1024 * 1024)]);
    expect(() => setMarkFile(t.id, 'big.png', `data:image/png;base64,${bigPng.toString('base64')}`)).toThrow(/too big/);
    const bigGlb = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(15 * 1024 * 1024)]);
    expect(() => setMarkFile(t.id, 'big.glb', `data:;base64,${bigGlb.toString('base64')}`)).toThrow(/too big/);
  });

  it('goes back to the emoji when removed', () => {
    const t = team('Mark four');
    setMarkFile(t.id, 'ship.glb', GLB);
    const back = removeMarkFile(t.id);
    expect(back.markFile).toBeNull();
    expect(markFile(back)).toBeNull();
    expect(files().filter((f) => f.startsWith(t.id))).toEqual([]);
  });

  it('never reaches a file outside the team-marks folder', () => {
    expect(() => markFile({ id: '../secrets', markFile: { kind: 'image', ext: 'png', at: 1 } })).toThrow(
      /No such team/,
    );
    expect(markFile({ id: 'x', markFile: { kind: 'image', ext: 'exe', at: 1 } })).toBeNull();
  });
});

describe('isMark()', () => {
  it('takes only bytes of the type named, within its size', () => {
    expect(isMark('png', bytes(PNG))).toBe(true);
    expect(isMark('glb', bytes(GLB))).toBe(true);
    expect(isMark('gif', bytes(PNG))).toBe(false);
    expect(isMark('png', Buffer.from('<svg/>'))).toBe(false);
    expect(isMark('glb', Buffer.from('plain words'))).toBe(false);
    expect(isMark('exe', bytes(PNG))).toBe(false);
    expect(isMark('png', Buffer.concat([bytes(PNG), Buffer.alloc(3 * 1024 * 1024)]))).toBe(false);
  });
});

// A link planted in the data folder in place of the team-marks folder or a mark must not reach a file elsewhere.
describe("a team's mark and links", () => {
  const outside = () => {
    const d = fs.mkdtempSync(path.join(os.homedir(), 'outside-marks-'));
    fs.writeFileSync(path.join(d, 'secret.png'), bytes(PNG));
    return d;
  };

  it('neither serves, writes nor deletes through a linked team-marks folder', () => {
    const t = team('Linked mark');
    const away = outside();
    fs.copyFileSync(path.join(away, 'secret.png'), path.join(away, `${t.id}.png`));
    fs.rmSync(projectData('team-marks'), { recursive: true, force: true });
    fs.symlinkSync(away, projectData('team-marks'), process.platform === 'win32' ? 'junction' : 'dir');
    try {
      const pointing = workflows.save({ ...t, markFile: { kind: 'image', ext: 'png', at: 1 } });
      expect(markFile(pointing)).toBeNull();
      expect(() => setMarkFile(t.id, 'logo.png', PNG)).toThrow(/link/);
      removeMarkFile(t.id);
      expect(fs.readdirSync(away).sort()).toEqual([`${t.id}.png`, 'secret.png'].sort());
    } finally {
      fs.rmSync(projectData('team-marks'));
    }
  });

  it('never serves a mark file that is a link, and a new one takes its place', (ctx) => {
    const t = team('Link file mark');
    const away = outside();
    const f = path.join(projectData('team-marks'), `${t.id}.png`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    try {
      fs.symlinkSync(path.join(away, 'secret.png'), f);
    } catch (e) {
      // file links need admin rights on Windows
      if ((e as NodeJS.ErrnoException).code === 'EPERM') return ctx.skip();
      throw e;
    }
    expect(markFile(workflows.save({ ...t, markFile: { kind: 'image', ext: 'png', at: 1 } }))).toBeNull();
    const saved = setMarkFile(t.id, 'logo.png', PNG);
    expect(fs.lstatSync(f).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(markFile(saved)!)).toEqual(bytes(PNG));
    expect(fs.readFileSync(path.join(away, 'secret.png'))).toEqual(bytes(PNG));
  });
});

describe("a backup's team marks", () => {
  it('go back only when they are real pictures or models of their type', async () => {
    const p = await createProject({
      name: 'Marks tampered',
      mode: 'new',
      folder: path.join(os.homedir(), 'team-marks', 'tampered'),
    });
    const good = team('Good mark');
    const fake = team('Fake mark');
    const wrong = team('Wrong mark');
    setMarkFile(good.id, 'logo.png', PNG);
    setMarkFile(fake.id, 'ship.glb', GLB);
    setMarkFile(wrong.id, 'logo.png', PNG);
    const data = packProject(listProjects().find((x) => x.id === p.id)!);
    // a backup changed by hand: a page as a "model", and a PNG named as a GIF
    data.teamMarks = (data.teamMarks || []).map((f) =>
      f.path === `${fake.id}.glb`
        ? { ...f, data: Buffer.from('<html><script>alert(1)</script></html>').toString('base64') }
        : f.path === `${wrong.id}.png`
          ? { ...f, path: `${wrong.id}.gif` }
          : f,
    );
    const { project } = await restoreBackup(encodeBackup(data), { name: 'Marks tampered again' });
    withProject(project, () => {
      expect(fs.readFileSync(markFile(workflows.get(good.id)!)!)).toEqual(bytes(PNG));
      expect(fs.readdirSync(projectData('team-marks')).sort()).toEqual([`${good.id}.png`]);
    });
  });
});
