// launch_program and open_path ask first for anything that runs code, judged on what really starts.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { riskOf } from '../../server/tools.ts';
import { launchTarget } from '../../server/programs.ts';
import { dataPath, ensureDir } from '../../server/util.ts';
import { until } from './wait.ts';

describe('launch risk', () => {
  it('an interpreter with a trailing space is still an interpreter', () => {
    const dir = ensureDir(dataPath('fake-bin'));
    const node = path.join(dir, process.platform === 'win32' ? 'node.exe' : 'node');
    fs.writeFileSync(node, '');
    // the same program for the check and the launch
    expect(launchTarget(`${node} `, true)?.exe).toBe(node);
    expect(riskOf('launch_program', { program: `${node} `, file: 'notes.txt' })).toBe('high');
    expect(riskOf('launch_program', { program: node, file: 'notes.txt' })).toBe('high');
    expect(riskOf('launch_program', { program: ' NODE ' })).toBe('high');
  });

  it('any version or windowless variant of an interpreter is one too', () => {
    const dir = ensureDir(dataPath('fake-bin-variants'));
    for (const name of ['python3.12', 'pythonw.exe', 'python3.12w', 'node22', 'javaw.exe', 'perl5.36', 'pwsh.exe']) {
      const exe = path.join(dir, name);
      fs.writeFileSync(exe, '');
      expect(riskOf('launch_program', { program: exe, file: path.join(dir, 'script.txt') }), name).toBe('high');
      expect(riskOf('launch_program', { program: name }), name).toBe('high');
    }
    // a program that only looks a bit like one is still a plain launch
    expect(riskOf('launch_program', { program: 'photoshop' })).toBe('low');
  });

  it('a program given by its path, or only found on the PATH, needs a yes', () => {
    const dir = ensureDir(dataPath('fake-programs'));
    for (const name of ['run.bat', 'tool.exe', 'tool']) {
      const p = path.join(dir, name);
      // (one that isn't there yet could be made before the launch)
      expect(riskOf('launch_program', { program: p }), name).toBe('high');
      fs.writeFileSync(p, '');
      expect(riskOf('launch_program', { program: p }), name).toBe('high');
      expect(riskOf('launch_program', { program: ` ${p} ` }), name).toBe('high');
    }
    // found on the PATH, and nowhere else
    const onPath = `zz-path-tool${process.platform === 'win32' ? '.exe' : ''}`;
    fs.writeFileSync(path.join(dir, onPath), '');
    const was = process.env.PATH;
    process.env.PATH = `${dir}${path.delimiter}${was}`;
    try {
      expect(launchTarget('zz-path-tool', false)).toMatchObject({ onPath: true });
      expect(riskOf('launch_program', { program: 'zz-path-tool' })).toBe('high');
    } finally {
      process.env.PATH = was;
    }
  });

  it('opens an ordinary file that is there without asking, and nothing else as a "file"', () => {
    const dir = ensureDir(dataPath('fake-files'));
    const picture = path.join(dir, 'picture.psd');
    fs.writeFileSync(picture, '');
    for (const [tool, args] of [
      ['launch_program', { program: 'photoshop' }],
      ['blender_open', {}],
      ['premiere_open', {}],
      ['maya_open', {}],
      ['houdini_open', {}],
      ['substance_open', { app: 'painter' }],
    ] as const) {
      const risk = (file?: string) => riskOf(tool, file === undefined ? args : { ...args, file });
      expect(risk(), tool).toBe('low');
      expect(risk(picture), tool).toBe('low');
      // an option, a folder, a file that isn't there, a relative path, one on another computer, a web address
      for (const file of [
        '/s',
        '--run',
        dir,
        path.join(dir, 'missing.psd'),
        'picture.psd',
        '\\\\pc\\share\\a.psd',
        'https://example.com/a.psd',
      ])
        expect(risk(file), `${tool} ${file}`).toBe('high');
    }
  });

  it('a script handed to a program needs a yes, Adobe scripts too', () => {
    expect(riskOf('launch_program', { program: 'photoshop', file: 'x.jsx' })).toBe('high');
    expect(riskOf('launch_program', { program: 'photoshop', file: 'x.jsxbin' })).toBe('high');
    expect(riskOf('launch_program', { program: 'photoshop', file: 'x.py. ' })).toBe('high');
    expect(riskOf('open_path', { path: 'C:/x/run.jsx' })).toBe('high');
    expect(riskOf('open_path', { path: 'C:/x/run.bat  ' })).toBe('high');
    expect(riskOf('open_path', { path: 'C:/x/picture.png' })).toBe('low');
  });
});

describe('a program path set in Settings', () => {
  it('is the one launched at once, whatever the last scan found', async () => {
    const { saveSettings } = await import('../../server/store.ts');
    const { discoverPrograms } = await import('../../server/programs.ts');
    await discoverPrograms();
    const dir = ensureDir(dataPath('fake-blender'));
    const exe = path.join(dir, process.platform === 'win32' ? 'blender-4.exe' : 'blender-4');
    fs.writeFileSync(exe, '');
    saveSettings({ paths: { blender: exe } });
    try {
      expect(launchTarget('blender', false)).toMatchObject({ exe, onPath: false });
    } finally {
      saveSettings({ paths: { blender: '' } });
    }
  });
});

describe('a program that is a script', () => {
  it('runs in its own folder, where the files it needs are', async () => {
    const { saveSettings } = await import('../../server/store.ts');
    const { launchProgram } = await import('../../server/programs.ts');
    const dir = ensureDir(dataPath('fake comfy'));
    const win = process.platform === 'win32';
    const script = path.join(dir, win ? 'run_nvidia_gpu.bat' : 'run.sh');
    fs.writeFileSync(script, win ? '@echo off\r\necho here> ran.txt\r\n' : '#!/bin/sh\necho here > ran.txt\n');
    fs.chmodSync(script, 0o755);
    saveSettings({ paths: { blender: script } });
    try {
      for (const program of ['blender', script]) {
        fs.rmSync(path.join(dir, 'ran.txt'), { force: true });
        await launchProgram(program);
        await until(() => fs.existsSync(path.join(dir, 'ran.txt')));
      }
    } finally {
      saveSettings({ paths: { blender: '' } });
    }
  });
});

describe('a program that cannot start', () => {
  it('says so instead of "Started"', async () => {
    const { saveSettings } = await import('../../server/store.ts');
    const { launchProgram } = await import('../../server/programs.ts');
    const dir = ensureDir(dataPath('fake-broken'));
    // (not a program at all, only named like one, and not runnable)
    const exe = path.join(dir, process.platform === 'win32' ? 'blender-broken.exe' : 'blender-broken');
    fs.writeFileSync(exe, 'not a program');
    if (process.platform !== 'win32') fs.chmodSync(exe, 0o644);
    saveSettings({ paths: { blender: exe } });
    try {
      await expect(launchProgram('blender')).rejects.toThrow(/didn't start/);
    } finally {
      saveSettings({ paths: { blender: '' } });
    }
  });
});
