// An agent's picture instead of its emoji: checked when it comes in, one file per agent, copied with a copy of the
// agent, set aside with a deleted agent (and back with it), kept through History, and carried by backups, clones and the project folder.
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleRpc } from '../../server/rpc.ts';
import { agents, listProjects, projectData, setActiveProject, withProject, workflows } from '../../server/store.ts';
import { newAgent } from '../../server/library.ts';
import { copyPicture, isPicture, pictureFile, removePicture, setPicture } from '../../server/agentpicture.ts';
import { cloneTeam, saveAgentPreset } from '../../server/presets.ts';
import { historyOf, restoreVersion, undelete } from '../../server/history.ts';
import { createProject } from '../../server/projects.ts';
import { cloneProject, encodeBackup, packProject, restoreBackup } from '../../server/backup.ts';
import * as sync from '../../server/projectsync.ts';
import type { Team } from '../../shared/types.ts';

// a real 1×1 PNG, and a real 1×1 GIF
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const files = (id: string) => fs.readdirSync(projectData('agent-pictures')).filter((f) => f.startsWith(`${id}.`));
/** The bytes of a data URL, to compare with a picture file. */
const bytes = (dataUrl: string) => Buffer.from(dataUrl.split(',')[1], 'base64');
const read = (f: string | null) => fs.readFileSync(f!);

let base = '';
const server = http.createServer(async (req, res) => {
  if (!(await handleRpc(req, res, '/api'))) res.writeHead(404).end();
});
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
const send = async (method: string, p: string, body?: unknown) => {
  const r = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
};

describe("an agent's picture", () => {
  it('saves a picture or a GIF, one at a time, and keeps the emoji', () => {
    const a = newAgent({ name: 'Painter', emoji: '🎨' });
    const pic = setPicture(a.id, 'me.png', PNG);
    expect(pic.picture).toMatchObject({ ext: 'png' });
    expect(pic.emoji).toBe('🎨');
    expect(pictureFile(pic)).toBe(path.join(projectData('agent-pictures'), `${a.id}.png`));
    expect(read(pictureFile(pic))).toEqual(bytes(PNG));
    const gif = setPicture(a.id, 'Wave.GIF', GIF);
    expect(gif.picture).toMatchObject({ ext: 'gif' });
    expect(read(pictureFile(gif))).toEqual(bytes(GIF));
    // the PNG went when the GIF came
    expect(files(a.id)).toEqual([`${a.id}.gif`]);
  });

  it('checks the name and what is really in the file', () => {
    const a = newAgent({ name: 'Checker' });
    expect(() => setPicture(a.id, 'x.svg', 'data:image/svg+xml;base64,PHN2Zy8+')).toThrow(/Pick a picture/);
    expect(() => setPicture(a.id, 'x.glb', PNG)).toThrow(/Pick a picture/);
    expect(() =>
      setPicture(a.id, 'x.png', `data:image/png;base64,${Buffer.from('<svg onload="x"/>').toString('base64')}`),
    ).toThrow(/isn't a real \.png/);
    expect(() => setPicture(a.id, 'x.gif', PNG)).toThrow(/isn't a real \.gif/);
    expect(() => setPicture(a.id, 'x.png', 'not a data url')).toThrow(/read that file/);
    const big = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(5 * 1024 * 1024)]);
    expect(() => setPicture(a.id, 'big.gif', `data:image/gif;base64,${big.toString('base64')}`)).toThrow(/too big/);
    expect(() => setPicture('nobody', 'x.png', PNG)).toThrow(/No such agent/);
    expect(agents.get(a.id)?.picture ?? null).toBeNull();
  });

  it('goes back to the emoji when removed', () => {
    const a = newAgent({ name: 'Remover' });
    setPicture(a.id, 'me.png', PNG);
    const back = removePicture(a.id);
    expect(back.picture).toBeNull();
    expect(pictureFile(back)).toBeNull();
    expect(files(a.id)).toEqual([]);
  });

  it('never reaches a file outside the agent-pictures folder', () => {
    expect(() => pictureFile({ id: '../secrets', picture: { ext: 'png', at: 1 } })).toThrow(/No such agent/);
    expect(() => pictureFile({ id: '..', picture: { ext: 'png', at: 1 } })).toThrow(/No such agent/);
    expect(pictureFile({ id: 'x', picture: { ext: 'exe', at: 1 } })).toBeNull();
  });

  it('is copied with a copy of the agent, and a preset leaves it out', () => {
    const a = newAgent({ name: 'Original' });
    setPicture(a.id, 'me.png', PNG);
    const copy = copyPicture(agents.get(a.id)!, newAgent({ name: 'Copy' }));
    expect(copy.picture).toMatchObject({ ext: 'png' });
    expect(pictureFile(copy)).not.toBe(pictureFile(agents.get(a.id)!));
    expect(read(pictureFile(copy))).toEqual(bytes(PNG));
    // copying its team with its agents
    const t = workflows.save({ name: 'Crew', members: [a.id], lead: a.id, steps: [] } as Partial<Team>);
    const teamCopy = cloneTeam(t.id, { withAgents: true });
    const member = agents.get(teamCopy.members[0])!;
    expect(member.id).not.toBe(a.id);
    expect(read(pictureFile(member))).toEqual(bytes(PNG));
    // (a preset is used in any project: it has no file to point at)
    const preset = saveAgentPreset(a.id);
    expect('picture' in preset.agent).toBe(false);
  });
});

describe("an agent's picture and its History", () => {
  it('stays as it is now when an earlier version is put back', () => {
    // a version from before it had a picture
    const a = newAgent({ name: 'Before' });
    agents.save({ ...agents.get(a.id)!, name: 'After' });
    setPicture(a.id, 'me.gif', GIF);
    restoreVersion('agent', a.id, historyOf('agent', a.id).versions[0].id);
    expect(agents.get(a.id)?.name).toBe('Before');
    expect(pictureFile(agents.get(a.id)!)).toBe(path.join(projectData('agent-pictures'), `${a.id}.gif`));
    // a version from when it had another picture (whose file has gone)
    const b = newAgent({ name: 'Png' });
    setPicture(b.id, 'me.png', PNG);
    agents.save({ ...agents.get(b.id)!, name: 'Png renamed' });
    setPicture(b.id, 'me.gif', GIF);
    restoreVersion('agent', b.id, historyOf('agent', b.id).versions[0].id);
    expect(agents.get(b.id)?.picture).toMatchObject({ ext: 'gif' });
    expect(pictureFile(agents.get(b.id)!)).not.toBeNull();
  });

  it('comes back with a deleted agent brought back', async () => {
    const a = newAgent({ name: 'Returning' });
    setPicture(a.id, 'me.png', PNG);
    await send('DELETE', `/api/agents/${a.id}`);
    expect(files(a.id)).toEqual([]);
    undelete('agent', a.id);
    const back = agents.get(a.id)!;
    expect(back.picture).toMatchObject({ ext: 'png' });
    expect(pictureFile(back)).not.toBeNull();
    expect(fs.existsSync(path.join(projectData('agent-pictures'), 'deleted', `${a.id}.png`))).toBe(false);
  });

  it('comes back as it was when deleted, also with a version from before it changed', async () => {
    const a = newAgent({ name: 'Was png' });
    setPicture(a.id, 'me.png', PNG);
    agents.save({ ...agents.get(a.id)!, name: 'Now gif' });
    setPicture(a.id, 'me.gif', GIF);
    await send('DELETE', `/api/agents/${a.id}`);
    // the version from when it had the PNG
    const older = historyOf('agent', a.id).versions.find((v) => !v.deleted);
    restoreVersion('agent', a.id, older!.id);
    const back = agents.get(a.id)!;
    expect(back.name).toBe('Was png');
    expect(back.picture).toMatchObject({ ext: 'gif' });
    expect(read(pictureFile(back))).toEqual(bytes(GIF));
    expect(
      fs.readdirSync(path.join(projectData('agent-pictures'), 'deleted')).filter((f) => f.startsWith(a.id)),
    ).toEqual([]);
  });

  it('is left off when the set-aside file has gone', async () => {
    const a = newAgent({ name: 'Lost' });
    setPicture(a.id, 'me.png', PNG);
    await send('DELETE', `/api/agents/${a.id}`);
    fs.rmSync(path.join(projectData('agent-pictures'), 'deleted', `${a.id}.png`));
    undelete('agent', a.id);
    expect(agents.get(a.id)?.picture ?? null).toBeNull();
  });
});

describe("an agent's picture over oRPC", () => {
  it('comes only from its own route, and is refused in plain words when it is wrong', async () => {
    const a = newAgent({ name: 'Routed' });
    // saving the agent can't make it point at a file
    const spoof = await send('PUT', `/api/agents/${a.id}`, { picture: { ext: 'png', at: 1 } });
    expect(spoof.json.picture ?? null).toBeNull();
    expect(
      await send('POST', `/api/agents/${a.id}/picture`, { name: 'bad.png', data: 'data:image/png;base64,AAAA' }),
    ).toEqual({
      status: 400,
      json: { error: "That file isn't a real .png." },
    });
    expect(
      (await send('POST', `/api/agents/${a.id}/picture`, { name: 'me.png', data: PNG })).json.picture,
    ).toMatchObject({
      ext: 'png',
    });
    // a save afterwards keeps it
    expect((await send('PUT', `/api/agents/${a.id}`, { name: 'Renamed' })).json.picture).toMatchObject({ ext: 'png' });
    expect((await send('DELETE', `/api/agents/${a.id}/picture`)).json.picture).toBeNull();
    expect((await send('DELETE', '/api/agents/nobody/picture')).status).toBe(404);
  });

  it('is copied by Duplicate and set aside when the agent is deleted', async () => {
    const a = newAgent({ name: 'Twin' });
    setPicture(a.id, 'me.png', PNG);
    const copy = (await send('POST', `/api/agents/${a.id}/duplicate`)).json as { id: string };
    expect(read(pictureFile(agents.get(copy.id)!))).toEqual(bytes(PNG));
    await send('DELETE', `/api/agents/${a.id}`);
    expect(files(a.id)).toEqual([]);
    expect(files(copy.id)).toEqual([`${copy.id}.png`]);
  });
});

describe("a project's agent pictures", () => {
  const folder = (name: string) => path.join(os.homedir(), 'agent-pictures', name);

  it('go into a clone (a backup restored)', async () => {
    const p = await createProject({ name: 'Faces', mode: 'new', folder: folder('faces') });
    const a = newAgent({ name: 'Face' });
    setPicture(a.id, 'me.gif', GIF);
    const copy = (await cloneProject(p.id, 'Faces copy')).project;
    const theirs = withProject(copy, () => agents.get(a.id)!);
    expect(theirs.picture).toMatchObject({ ext: 'gif' });
    expect(read(withProject(copy, () => pictureFile(theirs)))).toEqual(bytes(GIF));
  });

  it('go into a restored backup only when they are real pictures of their type', async () => {
    const p = await createProject({ name: 'Faces tampered', mode: 'new', folder: folder('faces-tampered') });
    const good = newAgent({ name: 'Good face' });
    const fake = newAgent({ name: 'Fake face' });
    const wrong = newAgent({ name: 'Wrong face' });
    setPicture(good.id, 'me.png', PNG);
    setPicture(fake.id, 'me.png', PNG);
    setPicture(wrong.id, 'me.gif', GIF);
    const data = packProject(listProjects().find((x) => x.id === p.id)!);
    // a backup changed by hand: a page as a "picture", and a PNG named as a GIF
    data.agentPictures = (data.agentPictures || []).map((f) =>
      f.path === `${fake.id}.png`
        ? { ...f, data: Buffer.from('<html><script>alert(1)</script></html>').toString('base64') }
        : f.path === `${wrong.id}.gif`
          ? { ...f, data: bytes(PNG).toString('base64') }
          : f,
    );
    const { project } = await restoreBackup(encodeBackup(data), { name: 'Faces tampered again' });
    withProject(project, () => {
      expect(read(pictureFile(agents.get(good.id)!))).toEqual(bytes(PNG));
      expect(pictureFile(agents.get(fake.id)!)).toBeNull();
      expect(pictureFile(agents.get(wrong.id)!)).toBeNull();
      expect(fs.readdirSync(projectData('agent-pictures')).sort()).toEqual([`${good.id}.png`]);
    });
  });

  it('come along with a copied project folder', async () => {
    const src = folder('faces-a');
    const p = await createProject({ name: 'Faces A', mode: 'new', folder: src });
    const a = newAgent({ name: 'Folder face' });
    setPicture(a.id, 'me.png', PNG);
    sync.saveProject(p.id);
    const dst = folder('faces-b');
    fs.cpSync(src, dst, { recursive: true });
    const b = await createProject({ name: 'Faces B', mode: 'existing', folder: dst });
    sync.restoreInto(b.id, dst);
    setActiveProject(b.id);
    expect(read(pictureFile(agents.get(a.id)!))).toEqual(bytes(PNG));
  });
});

describe('isPicture()', () => {
  it('takes only bytes of the type named, up to 5 MB', () => {
    expect(isPicture('png', bytes(PNG))).toBe(true);
    expect(isPicture('gif', bytes(PNG))).toBe(false);
    expect(isPicture('png', Buffer.from('<svg/>'))).toBe(false);
    expect(isPicture('gif', Buffer.concat([bytes(GIF), Buffer.alloc(5 * 1024 * 1024)]))).toBe(false);
  });
});

// A link planted in the data folder in place of the pictures folder or a picture must not reach a file elsewhere.
describe("an agent's picture and links", () => {
  const folder = (name: string) => path.join(os.homedir(), 'agent-pictures', name);
  const outside = () => {
    const d = fs.mkdtempSync(path.join(os.homedir(), 'outside-pictures-'));
    fs.writeFileSync(path.join(d, 'secret.png'), bytes(PNG));
    return d;
  };

  it('neither serves, writes nor deletes through a linked pictures folder', async () => {
    await createProject({ name: 'Linked faces', mode: 'new', folder: folder('linked') });
    const a = newAgent({ name: 'Linked' });
    const away = outside();
    fs.copyFileSync(path.join(away, 'secret.png'), path.join(away, `${a.id}.png`));
    fs.rmSync(projectData('agent-pictures'), { recursive: true, force: true });
    fs.symlinkSync(away, projectData('agent-pictures'), process.platform === 'win32' ? 'junction' : 'dir');
    const pointing = agents.save({ ...agents.get(a.id)!, picture: { ext: 'png', at: 1 } });
    expect(pictureFile(pointing)).toBeNull();
    expect(() => setPicture(a.id, 'me.gif', GIF)).toThrow(/link/);
    removePicture(a.id);
    expect(fs.readdirSync(away).sort()).toEqual([`${a.id}.png`, 'secret.png'].sort());
    fs.rmSync(projectData('agent-pictures'));
  });

  it('never serves a picture file that is a link, and a new picture takes its place', (ctx) => {
    const a = newAgent({ name: 'Link file' });
    const away = outside();
    const f = path.join(projectData('agent-pictures'), `${a.id}.png`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    try {
      fs.symlinkSync(path.join(away, 'secret.png'), f);
    } catch (e) {
      // file links need admin rights on Windows
      if ((e as NodeJS.ErrnoException).code === 'EPERM') return ctx.skip();
      throw e;
    }
    expect(pictureFile(agents.save({ ...agents.get(a.id)!, picture: { ext: 'png', at: 1 } }))).toBeNull();
    const saved = setPicture(a.id, 'me.png', PNG);
    expect(fs.lstatSync(f).isSymbolicLink()).toBe(false);
    expect(read(pictureFile(saved))).toEqual(bytes(PNG));
    expect(read(path.join(away, 'secret.png'))).toEqual(bytes(PNG));
    // and a copy doesn't write through a link in the copy's place
    const to = newAgent({ name: 'Link copy' });
    const dest = path.join(projectData('agent-pictures'), `${to.id}.png`);
    fs.writeFileSync(path.join(away, 'other.png'), 'keep');
    fs.symlinkSync(path.join(away, 'other.png'), dest);
    copyPicture(saved, to);
    expect(fs.lstatSync(dest).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(path.join(away, 'other.png'), 'utf8')).toBe('keep');
  });
});
