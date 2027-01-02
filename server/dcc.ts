// Scripts and command lines for the 3D, texture, CAD, 3D printing and NVIDIA tools.
// No side effects here, so tests can check them without the programs installed.
import fs from 'node:fs';
import path from 'node:path';
import { readZip } from './unzip.ts';

/** A Python string literal for a path or name (JSON strings are valid Python strings). */
const pyStr = (s: string): string => JSON.stringify(s);

/** The mayapy script: start Maya without a window, open a scene, run the code, save. */
export function mayaScript({ code, scene, saveAs }: { code: string; scene?: string; saveAs?: string }): string {
  const type = saveAs && /\.mb$/i.test(saveAs) ? 'mayaBinary' : 'mayaAscii';
  return [
    'import maya.standalone',
    "maya.standalone.initialize(name='python')",
    'import maya.cmds as cmds',
    scene ? `cmds.file(${pyStr(scene)}, open=True, force=True)` : '',
    code,
    saveAs
      ? `cmds.file(rename=${pyStr(saveAs)})\ncmds.file(save=True, force=True, type='${type}')\nprint('Saved', ${pyStr(saveAs)})`
      : '',
    'maya.standalone.uninitialize()',
    '',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/** The hython script: open a .hip file, run the code, save. */
export function houdiniScript({ code, hip, saveAs }: { code: string; hip?: string; saveAs?: string }): string {
  return [
    'import hou',
    hip ? `hou.hipFile.load(${pyStr(hip)}, suppress_save_prompt=True, ignore_load_warnings=True)` : '',
    code,
    saveAs ? `hou.hipFile.save(${pyStr(saveAs)})\nprint('Saved', ${pyStr(saveAs)})` : '',
    '',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/** The program next to a main one (mayapy next to maya.exe, hython next to houdini.exe). */
export const sibling = (exe: string, name: string): string => path.join(path.dirname(exe), name);

/** Texture sizes Substance takes, as the power of two it wants ($outputsize 11 = 2048). */
export function sizeLog2(size: number): number {
  const n = Math.log2(size);
  if (!Number.isInteger(n) || n < 4 || n > 13)
    throw new Error('size must be a power of two from 16 to 8192, like 1024, 2048 or 4096.');
  return n;
}

const TEXTURE_FORMATS = ['png', 'jpg', 'tga', 'tif', 'exr', 'hdr', 'bmp', 'psd', 'dds'];

/** sbsrender arguments: render every output of a .sbsar to image files. */
export function sbsrenderArgs({
  input,
  outputDir,
  format = 'png',
  size,
  graph,
  values = {},
}: {
  input: string;
  outputDir: string;
  format?: string;
  size?: number;
  graph?: string;
  values?: Record<string, string | number>;
}): string[] {
  const fmt = format.toLowerCase().replace(/^\./, '');
  if (!TEXTURE_FORMATS.includes(fmt)) throw new Error(`format must be one of ${TEXTURE_FORMATS.join(', ')}.`);
  const sets = Object.entries(values).map(([k, v]) => {
    if (!/^[\w$][\w$/.-]*$/.test(k)) throw new Error(`"${k}" is not a parameter name.`);
    return ['--set-value', `${k}@${v}`];
  });
  const n = size ? sizeLog2(size) : null;
  return [
    'render',
    '--input',
    input,
    ...(graph ? ['--input-graph', graph] : []),
    '--output-path',
    outputDir,
    '--output-name',
    '{inputGraphUrl}_{outputNodeName}',
    '--output-format',
    fmt,
    ...(n ? ['--set-value', `$outputsize@${n},${n}`] : []),
    ...sets.flat(),
  ];
}

const MODEL_FORMATS = ['stl', '3mf', 'obj', 'off', 'amf', 'dxf', 'svg', 'png', 'pdf'];

/** openscad arguments: render a .scad file to a model or image, with variables set (-D). */
export function openscadArgs({
  input,
  output,
  defines = {},
}: {
  input: string;
  output: string;
  defines?: Record<string, string | number | boolean>;
}): string[] {
  const ext = path.extname(output).slice(1).toLowerCase();
  if (!MODEL_FORMATS.includes(ext)) throw new Error(`The output must end in .${MODEL_FORMATS.join(', .')}.`);
  const sets = Object.entries(defines).map(([k, v]) => {
    if (!/^[A-Za-z_$][\w$]*$/.test(k)) throw new Error(`"${k}" is not an OpenSCAD variable name.`);
    return [
      '-D',
      `${k}=${typeof v === 'string' && !/^[-\d.]+$|^(true|false|undef)$|^[[("]/.test(v) ? JSON.stringify(v) : v}`,
    ];
  });
  return ['-o', output, ...sets.flat(), input];
}

/** The files OpenSCAD code reads in, as they are named there. (scad: more code, to look through in turn.) Throws on a
 *  name that is worked out (a variable, str(…)): which file that is can't be told without running it. */
export function scadReads(code: string): { name: string; scad: boolean }[] {
  const found: { name: string; scad: boolean }[] = [];
  // the code without comments and include lines, each string as its number in quotes
  const strings: string[] = [];
  const plain = code.replace(
    /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|\b(?:include|use)\s*<([^>]*)>/g,
    (m, file: string | undefined) => {
      if (file !== undefined) return found.push({ name: file.trim(), scad: true }) ? ';' : '';
      if (!m.startsWith('"')) return ' ';
      const text = m.replace(/^"|"$/g, '');
      strings.push(
        text.replace(
          /\\(?:u([0-9a-f]{4})|U([0-9a-f]{6})|x([0-7][0-9a-f])|([\s\S]))/gi,
          (_, u4, u6, x2, one: string) => {
            const hex = (u4 ?? u6 ?? x2) as string | undefined;
            if (hex) return String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff));
            return ({ n: '\n', t: '\t', r: '\r' } as Record<string, string>)[one] ?? one;
          },
        ),
      );
      return `"${strings.length - 1}"`;
    },
  );
  const add = (value: string, call: string) => {
    const one = /^\s*"(\d+)"\s*$/.exec(value);
    if (!one)
      throw new Error(
        `The model works out the name of a file it reads (${call}). Write the name itself there, in quotes.`,
      );
    found.push({ name: strings[Number(one[1])]!, scad: false });
  };
  // up to the "," or the bracket that ends it
  const valueAt = (from: number): string => {
    let depth = 0;
    let to = from;
    for (; to < plain.length; to++) {
      const c = plain[to]!;
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c) && depth-- === 0) break;
      else if ((c === ',' && depth === 0) || c === ';') break;
    }
    return plain.slice(from, to);
  };
  // the first argument of what reads files, unless it has a name of its own; and "file" wherever it is given
  for (const m of plain.matchAll(/\b(import|import_stl|import_off|import_dxf|surface|dxf_dim|dxf_cross)\s*\(/g)) {
    const first = valueAt(m.index + m[0].length);
    if (first.trim() && !/^\s*[\w$]+\s*=(?!=)/.test(first)) add(first, m[1]!);
  }
  for (const m of plain.matchAll(/\bfile\s*=(?!=)/g)) add(valueAt(m.index + m[0].length), 'file =');
  return found;
}

// PrusaSlicer options that take files or folders, do something other than set a print setting, or run programs
const NOT_A_SETTING =
  /^(no-)?(load|o|output|output-filename-format|save|datadir|loadconfig|config|post-process|export-.*|import-.*|info|help.*|(physical-)?(printer|print|material)-profile|gcodeviewer|single-instance.*|delete-after-load|threads|loglevel|sw-renderer|opengl-.*|app-updater|.*-file|.*-files|.*-path|.*-dir)$/;

// post_process is the setting that runs programs once the G-code is written: "post_process = <command>" in an .ini
// profile, and "; post_process = <command>" in the config a G-code file, or a .3mf or .amf project, carries. A command
// with spaces is quoted, and several are parted by ";", so only blanks, quotes and ";" after the "=" mean none.
// Anything else said about it counts: this only has to be sure when it says there is none.
function setsPostProcess(text: string): boolean {
  for (const m of text.matchAll(/post[-_]?process([^\n]*)/gi)) if (!/^\s*=[\s";]*$/.test(m[1]!)) return true;
  return false;
}

const XML_ENTITIES: Record<string, string> = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };
const unescapeXml = (s: string): string =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(quot|apos|lt|gt|amp));/gi, (m, hex: string, dec: string, name: string) => {
    const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : 0;
    return name ? XML_ENTITIES[name.toLowerCase()]! : code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });

/** Settings in a file, as text or (xml) inside XML, where the name can be written in pieces (&#95; for _, a comment in
 *  the middle). Bytes that aren't text, and XML that defines its own shorthands, can't be judged: they count. */
function bytesSetPostProcess(data: Buffer, xml: boolean): boolean {
  if (data.includes(0)) return true;
  const text = data.toString('utf8');
  if (!xml) return setsPostProcess(text);
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(text)) return true;
  const plain = text
    .replace(/<!--[\s\S]*?-->|<!\[CDATA\[|\]\]>|<\?[\s\S]*?\?>/g, '')
    .replace(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g, '');
  return setsPostProcess(unescapeXml(text)) || setsPostProcess(unescapeXml(plain));
}

// A zip can say twice where its list of files is, the second time for archives over 4 GB. readZip reads the first
// and PrusaSlicer the second, so the two have to be the same list.
function oneFileList(zip: Buffer): boolean {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]), zip.length - 22);
  const second = end - 20;
  if (end < 0 || second < 0 || zip.readUInt32LE(second) !== 0x07064b50) return end >= 0;
  const at = Number(zip.readBigUInt64LE(second + 8));
  return (
    zip.readUInt32LE(at) === 0x06064b50 &&
    Number(zip.readBigUInt64LE(at + 32)) === zip.readUInt16LE(end + 10) &&
    Number(zip.readBigUInt64LE(at + 48)) === zip.readUInt32LE(end + 16)
  );
}

// Models that are only a shape: PrusaSlicer reads no settings from them.
const ONLY_A_SHAPE = /\.(stl|obj|step|stp|svg)$/i;

const IS_XML = /(\.amf|\.xml|_model\.config)$/i;

/** Whether a model, or a profile (loaded as settings, whatever it is called), would run a program after slicing: its
 *  post_process setting. A file that can't be read or judged counts as one that might. */
export function runsAfterSlicing(file: string, { profile = false }: { profile?: boolean } = {}): boolean {
  if (!profile && ONLY_A_SHAPE.test(file)) return false;
  try {
    const buf = fs.readFileSync(file);
    if (buf.toString('latin1', 0, 2) !== 'PK')
      return /\.3mf$/i.test(file) || bytesSetPostProcess(buf, !profile && IS_XML.test(file));
    return (
      !oneFileList(buf) ||
      readZip(buf, { links: true }).some((e) =>
        /\.(config|ini|amf|xml|txt|gcode)$/i.test(e.name)
          ? bytesSetPostProcess(e.data, IS_XML.test(e.name))
          : setsPostProcess(e.data.toString('latin1')),
      )
    );
  } catch {
    return true;
  }
}

/** prusa-slicer-console arguments: slice a model to G-code with saved profiles and a few settings. */
export function prusaSlicerArgs({
  input,
  output,
  profiles = [],
  settings = {},
}: {
  input: string;
  output: string;
  profiles?: string[];
  settings?: Record<string, string | number | boolean>;
}): string[] {
  if (!/\.(gcode|bgcode)$/i.test(output)) throw new Error('The output must end in .gcode or .bgcode.');
  const opts = Object.entries(settings).flatMap(([k, v]) => {
    const key = k.toLowerCase().replace(/_/g, '-');
    if (!/^[a-z][a-z0-9-]*$/.test(key)) throw new Error(`"${k}" is not a PrusaSlicer setting name.`);
    // Files go in profiles, input and output, where they are checked; settings that name files, read or
    // write elsewhere, or run a program (post-process) are refused.
    if (NOT_A_SETTING.test(key))
      throw new Error(`"${k}" can't be set here: give profiles in "profiles", and the files in "input" and "output".`);
    if (v === true) return [`--${key}`];
    if (v === false) return [`--no-${key}`];
    return [`--${key}`, String(v)];
  });
  return [
    '--export-gcode',
    ...(/\.bgcode$/i.test(output) ? ['--binary-gcode'] : []),
    ...profiles.flatMap((p) => ['--load', p]),
    ...opts,
    '--output',
    output,
    input,
  ];
}

/** What nvidia-smi --query-gpu is asked for, in this order. */
export const GPU_FIELDS = [
  'name',
  'driver_version',
  'temperature.gpu',
  'utilization.gpu',
  'memory.used',
  'memory.total',
  'power.draw',
];

/** nvidia-smi's CSV (no header, no units) as plain lines, one per graphics card. */
export function formatGpus(csv: string): string {
  const rows = csv
    .split(/\r?\n/)
    .map((l) => l.split(',').map((x) => x.trim()))
    .filter((r) => r.length >= GPU_FIELDS.length && r[0]);
  if (!rows.length) return 'No NVIDIA graphics card answered.';
  const num = (v: string, unit: string): string => (/^[\d.]+$/.test(v) ? `${v}${unit}` : 'n/a');
  return rows
    .map(([name, driver, temp, util, used, total, power], i) => {
      const mem =
        /^[\d.]+$/.test(used) && /^[\d.]+$/.test(total)
          ? `${(+used / 1024).toFixed(1)} of ${(+total / 1024).toFixed(1)} GB memory used`
          : 'memory n/a';
      return `GPU ${i}: ${name} (driver ${driver}): ${num(util, '%')} busy, ${num(temp, '°C')}, ${mem}, ${num(power, ' W')}`;
    })
    .join('\n');
}

/** nvtt_export arguments: compress an image into a DDS (or KTX) texture for games. */
export function nvttArgs({
  input,
  output,
  format = 'bc7',
  mips = true,
}: {
  input: string;
  output: string;
  format?: string;
  mips?: boolean;
}): string[] {
  if (!/\.(dds|ktx2?)$/i.test(output)) throw new Error('The output must end in .dds, .ktx or .ktx2.');
  if (!/^[a-z0-9_]+$/i.test(format))
    throw new Error('format is a compression name such as bc7, bc1, bc3, bc4, bc5 or rgba8.');
  // since 2024.1 --no-mips only stops reading mips; one mip level is what stops making them
  return [
    input,
    '--format',
    format.toLowerCase(),
    ...(mips ? [] : ['--no-mips', '--max-mip-count', '1']),
    '--output',
    output,
  ];
}

/** HandBrakeCLI arguments: convert or shrink a video with a built-in preset, optionally a set quality and encoder. */
export function handbrakeArgs({
  input,
  output,
  preset = 'Fast 1080p30',
  quality,
  encoder,
}: {
  input: string;
  output: string;
  preset?: string;
  quality?: number;
  encoder?: string;
}): string[] {
  if (!/\.(mp4|m4v|mkv|webm)$/i.test(output)) throw new Error('The output must end in .mp4, .m4v, .mkv or .webm.');
  if (!/^[\w .()/+-]{2,80}$/.test(preset)) throw new Error('That is not a HandBrake preset name.');
  if (quality !== undefined && !(quality >= 0 && quality <= 63))
    throw new Error('quality is a number from 0 (best) to 51, 22 is a good default.');
  if (encoder !== undefined && !/^[a-z0-9_]+$/.test(encoder))
    throw new Error('encoder is a name such as x264, x265, nvenc_h264, nvenc_h265 or svt_av1.');
  return [
    '-i',
    input,
    '-o',
    output,
    '--preset',
    preset,
    ...(quality !== undefined ? ['-q', String(quality)] : []),
    ...(encoder ? ['-e', encoder] : []),
  ];
}
