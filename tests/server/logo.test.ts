// A project's logo (kept in <folder>/.dashboard) and the short description the Brain panel shows.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addNote,
  backgroundFile,
  brainFolder,
  createProject,
  logoFile,
  modelFile,
  projectSummary,
  removeBackground,
  removeLogo,
  removeModel,
  setBackground,
  setBackgroundFromFile,
  setLogo,
  sniffVideo,
  updateProject,
  withLogo,
} from '../../server/projects.ts';
import { byteRange } from '../../server/util.ts';

// a real 1×1 PNG
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const folder = (name: string) => path.join(os.homedir(), 'projects', name);

describe('project logo', () => {
  it('saves a PNG into the project folder and reports when it changed', async () => {
    const p = await createProject({ name: 'Logo one', mode: 'new', folder: folder('logo-one') });
    expect(withLogo(p).logoAt).toBeNull();
    const after = setLogo(p.id, PNG);
    expect(logoFile(p)).toBe(path.join(p.brainPath, '.dashboard', 'logo.png'));
    expect(after.logoAt).toBeTypeOf('number');
  });

  it('replaces the old logo, even when the new one has another type', async () => {
    const p = await createProject({ name: 'Logo two', mode: 'new', folder: folder('logo-two') });
    setLogo(p.id, PNG);
    const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    setLogo(p.id, gif);
    expect(fs.readdirSync(path.join(p.brainPath, '.dashboard')).filter((n) => n.startsWith('logo.'))).toEqual([
      'logo.gif',
    ]);
  });

  it('checks what the bytes really are, not what the browser says', async () => {
    const p = await createProject({ name: 'Logo three', mode: 'new', folder: folder('logo-three') });
    const fakePng = `data:image/png;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`;
    expect(() => setLogo(p.id, fakePng)).toThrow(/PNG, JPG/);
    expect(() => setLogo(p.id, 'data:image/svg+xml;base64,PHN2Zy8+')).toThrow();
    expect(() => setLogo(p.id, 'not a data url')).toThrow();
    expect(logoFile(p)).toBeNull();
  });

  it('refuses images over 3 MB', async () => {
    const p = await createProject({ name: 'Logo four', mode: 'new', folder: folder('logo-four') });
    const big = Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.alloc(3 * 1024 * 1024)]);
    expect(() => setLogo(p.id, `data:image/png;base64,${big.toString('base64')}`)).toThrow(/too big/);
  });

  it('removes the logo', async () => {
    const p = await createProject({ name: 'Logo five', mode: 'new', folder: folder('logo-five') });
    setLogo(p.id, PNG);
    expect(removeLogo(p.id).logoAt).toBeNull();
    expect(logoFile(p)).toBeNull();
  });
});

describe('project background', () => {
  it('saves a picture next to the logo, replaces it and removes it', async () => {
    const p = await createProject({ name: 'Back one', mode: 'new', folder: folder('back-one') });
    expect(withLogo(p).backgroundAt).toBeNull();
    expect(setBackground(p.id, PNG).backgroundAt).toBeTypeOf('number');
    expect(backgroundFile(p)).toBe(path.join(p.brainPath, '.dashboard', 'background.png'));
    setBackground(p.id, 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');
    expect(fs.readdirSync(path.join(p.brainPath, '.dashboard')).filter((n) => n.startsWith('background.'))).toEqual([
      'background.gif',
    ]);
    // the logo is its own file
    expect(logoFile(p)).toBeNull();
    expect(removeBackground(p.id).backgroundAt).toBeNull();
    expect(backgroundFile(p)).toBeNull();
  });

  it('copies a picture file, and refuses what is not a picture', async () => {
    const p = await createProject({ name: 'Back two', mode: 'new', folder: folder('back-two') });
    const pic = path.join(p.brainPath, 'sky.png');
    fs.writeFileSync(pic, Buffer.from(PNG.split(',')[1], 'base64'));
    setBackgroundFromFile(p.id, pic);
    expect(fs.readFileSync(backgroundFile(p)!)).toEqual(fs.readFileSync(pic));
    const fake = path.join(p.brainPath, 'fake.png');
    fs.writeFileSync(fake, '<svg onload="alert(1)"/>');
    expect(() => setBackgroundFromFile(p.id, fake)).toThrow(/PNG, JPG/);
    expect(() => setBackgroundFromFile(p.id, path.join(p.brainPath, 'nope.png'))).toThrow(/no file/);
    expect(() => setBackgroundFromFile(p.id, p.brainPath)).toThrow(/not a file/);
    // the old one stays when the new one is refused
    expect(backgroundFile(p)).not.toBeNull();
  });
});

// the first bytes of a WebM (an EBML header naming "webm") and of an MP4 (an ftyp box)
const WEBM = Buffer.concat([
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84]),
  Buffer.from('webm'),
  Buffer.alloc(64),
]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64)]);
const MOV = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from('ftypqt  '), Buffer.alloc(64)]);

describe('project background video', () => {
  it('tells a WebM and an MP4 (or a QuickTime movie) by their bytes', () => {
    expect(sniffVideo(WEBM)).toBe('webm');
    expect(sniffVideo(MP4)).toBe('mp4');
    expect(sniffVideo(MOV)).toBe('mp4');
    expect(sniffVideo(Buffer.from(PNG.split(',')[1], 'base64'))).toBeNull();
    expect(sniffVideo(Buffer.from('<svg onload="alert(1)"/>'))).toBeNull();
  });

  it('saves a video in place of a picture, says what it is, and removes it', async () => {
    const p = await createProject({ name: 'Back video', mode: 'new', folder: folder('back-video') });
    setBackground(p.id, PNG);
    const after = setBackground(p.id, `data:video/webm;base64,${WEBM.toString('base64')}`);
    expect(after.backgroundExt).toBe('webm');
    expect(after.backgroundAt).toBeTypeOf('number');
    const names = () => fs.readdirSync(path.join(p.brainPath, '.dashboard')).filter((n) => n.startsWith('background.'));
    expect(names()).toEqual(['background.webm']);
    // the type comes from the bytes: an MP4 sent as WebM is kept as an MP4
    expect(setBackground(p.id, `data:video/webm;base64,${MP4.toString('base64')}`).backgroundExt).toBe('mp4');
    expect(names()).toEqual(['background.mp4']);
    expect(setBackground(p.id, PNG).backgroundExt).toBe('png');
    expect(names()).toEqual(['background.png']);
    setBackground(p.id, `data:video/mp4;base64,${MP4.toString('base64')}`);
    const gone = removeBackground(p.id);
    expect(gone.backgroundAt).toBeNull();
    expect(gone.backgroundExt).toBeNull();
    expect(names()).toEqual([]);
  });

  it('copies a video file, and refuses a fake one and one too big', async () => {
    const p = await createProject({ name: 'Back video two', mode: 'new', folder: folder('back-video-two') });
    const mov = path.join(p.brainPath, 'clip.mov');
    fs.writeFileSync(mov, MOV);
    expect(setBackgroundFromFile(p.id, mov).backgroundExt).toBe('mp4');
    const fake = path.join(p.brainPath, 'fake.mp4');
    fs.writeFileSync(fake, 'not a video at all');
    expect(() => setBackgroundFromFile(p.id, fake)).toThrow(/WebM or MP4/);
    expect(() => setBackground(p.id, `data:video/mp4;base64,${Buffer.from('nope').toString('base64')}`)).toThrow(
      /WebM or MP4/,
    );
    // a video may be up to 80 MB, a picture 18 MB
    const video = Buffer.concat([MP4, Buffer.alloc(30 * 1024 * 1024)]);
    expect(setBackground(p.id, `data:video/mp4;base64,${video.toString('base64')}`).backgroundExt).toBe('mp4');
    const png = Buffer.from(PNG.split(',')[1]!, 'base64');
    const bigPicture = Buffer.concat([png, Buffer.alloc(18 * 1024 * 1024)]);
    expect(() => setBackground(p.id, `data:image/png;base64,${bigPicture.toString('base64')}`)).toThrow(
      'That image is too big (18 MB at most).',
    );
    // (a file over it is refused before it is read)
    const huge = path.join(p.brainPath, 'huge.mp4');
    fs.writeFileSync(huge, MP4);
    fs.truncateSync(huge, 80 * 1024 * 1024 + 1);
    expect(() => setBackgroundFromFile(p.id, huge)).toThrow('That file is too big (80 MB at most).');
    // (a logo still takes pictures only)
    expect(() => setLogo(p.id, `data:video/mp4;base64,${MP4.toString('base64')}`)).toThrow(/PNG, JPG/);
    expect(backgroundFile(p)).toBe(path.join(p.brainPath, '.dashboard', 'background.mp4'));
  });
});

describe('byte ranges (videos play from these)', () => {
  it('reads one range, the last bytes or the rest, and refuses one past the end', () => {
    expect(byteRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(byteRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
    expect(byteRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(byteRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 });
    expect(byteRange('bytes=1000-', 1000)).toBe('unsatisfiable');
    expect(byteRange('bytes=50-10', 1000)).toBe('unsatisfiable');
    // the whole file for none, several, or nonsense
    expect(byteRange(undefined, 1000)).toBeNull();
    expect(byteRange('bytes=0-1,5-9', 1000)).toBeNull();
    expect(byteRange('bytes=-', 1000)).toBeNull();
    expect(byteRange('items=0-1', 1000)).toBeNull();
  });
});

describe('project summary', () => {
  it("uses the project's description first", async () => {
    const p = await createProject({
      name: 'Sum one',
      mode: 'new',
      folder: folder('sum-one'),
      description: 'A launch campaign for NET.',
    });
    expect(projectSummary(p)).toEqual({ text: 'A launch campaign for NET.', from: 'description' });
  });

  it('else the first real paragraph of PROJECT.md (skipping headings)', async () => {
    const p = await createProject({ name: 'Sum two', mode: 'new', folder: folder('sum-two') });
    fs.writeFileSync(
      path.join(p.brainPath, 'PROJECT.md'),
      '# Sum two\n\n## What it is\n\nA game about\nbuilding cities.\n\n## Goals\n\nShip it.',
    );
    expect(projectSummary(p)).toEqual({ text: 'A game about building cities.', from: 'PROJECT.md' });
  });

  it('says nothing when there is nothing to say', async () => {
    const p = await createProject({ name: 'Sum three', mode: 'new', folder: folder('sum-three') });
    expect(projectSummary(updateProject(p.id, { description: '' })).text).toBe('');
  });
});

// Links planted in a project folder (junctions need no admin rights on Windows; elsewhere 'junction' makes a plain folder link)
describe('links in the project folder', () => {
  it("doesn't serve or remove a logo or model through a .dashboard link", async () => {
    const p = await createProject({ name: 'Logo link', mode: 'new', folder: folder('logo-link') });
    const outside = fs.mkdtempSync(path.join(os.homedir(), 'outside-media-'));
    fs.writeFileSync(path.join(outside, 'logo.png'), 'private-sentinel');
    fs.writeFileSync(path.join(outside, 'brain-model.glb'), 'private-sentinel');
    fs.rmSync(path.join(p.brainPath, '.dashboard'), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(p.brainPath, '.dashboard'), 'junction');
    expect(logoFile(p)).toBeNull();
    expect(modelFile(p)).toBeNull();
    removeLogo(p.id);
    removeModel(p.id);
    expect(fs.readdirSync(outside).sort()).toEqual(['brain-model.glb', 'logo.png']);
  });

  it('opens only real folders inside the Brain in Finder / Explorer', async () => {
    const p = await createProject({ name: 'Open folder', mode: 'new', folder: folder('open-folder') });
    fs.mkdirSync(path.join(p.brainPath, 'notes'), { recursive: true });
    const real = (x: string) => fs.realpathSync.native(x);
    expect(brainFolder(undefined, p)).toBe(p.brainPath);
    expect(real(brainFolder(path.join(p.brainPath, 'notes'), p))).toBe(real(path.join(p.brainPath, 'notes')));
    expect(real(brainFolder('notes', p))).toBe(real(path.join(p.brainPath, 'notes')));
    // a file would be run, a folder outside or a link out of the Brain isn't the Brain's
    expect(() => brainFolder(path.join(p.brainPath, 'BRAIN.md'), p)).toThrow(/Brain folder/);
    expect(() => brainFolder(os.homedir(), p)).toThrow(/Brain folder/);
    expect(() => brainFolder('../', p)).toThrow(/Brain folder/);
    const outside = fs.mkdtempSync(path.join(os.homedir(), 'outside-open-'));
    fs.symlinkSync(outside, path.join(p.brainPath, 'elsewhere'), 'junction');
    expect(() => brainFolder(path.join(p.brainPath, 'elsewhere'), p)).toThrow(/Brain folder/);
  });

  it("doesn't write a note through a notes link", async () => {
    const p = await createProject({ name: 'Note link', mode: 'new', folder: folder('note-link') });
    const outside = fs.mkdtempSync(path.join(os.homedir(), 'outside-notes-'));
    fs.writeFileSync(path.join(outside, 'precious.md'), 'keep me');
    fs.rmSync(path.join(p.brainPath, 'notes'), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(p.brainPath, 'notes'), 'junction');
    expect(() => addNote('precious', 'overwritten by note', p)).toThrow(/link/);
    expect(fs.readFileSync(path.join(outside, 'precious.md'), 'utf8')).toBe('keep me');
    // a plain notes folder still works
    fs.rmSync(path.join(p.brainPath, 'notes'));
    expect(fs.readFileSync(addNote('fine', 'hello', p), 'utf8')).toBe('hello');
  });

  it('replaces the note of the same name only, in any language', async () => {
    const p = await createProject({ name: 'Note names', mode: 'new', folder: folder('note-names') });
    const notes = [
      addNote('note.md', 'one', p),
      addNote('note.md', 'two', p),
      addNote('会議', 'three', p),
      addNote('予算', 'four', p),
      addNote('a/b', 'five', p),
      addNote('a:b', 'six', p),
    ];
    expect(notes.map((f) => path.basename(f))).toEqual([
      'note.md',
      'note.md',
      '会議.md',
      '予算.md',
      'a_b.md',
      'a_b (2).md',
    ]);
    expect(notes.slice(1).map((f) => fs.readFileSync(f, 'utf8'))).toEqual(['two', 'three', 'four', 'five', 'six']);
  });
});
