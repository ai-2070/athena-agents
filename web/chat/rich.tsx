// "Rich answers": an answer written in OpenUI Lang (an agent with Rich answers on) rendered as live
// components (cards, tables, charts, forms) with OpenUI's chat component library. Loaded only when an
// answer needs it: the library (charts, forms…) is big.
import { useCallback, useSyncExternalStore } from 'react';
import { BuiltinActionType, Renderer } from '@openuidev/react-lang';
import type { ActionEvent } from '@openuidev/react-lang';
// (from the package root, not its subpaths: the component library and the theme must be the same copy,
// or the components never see the theme — genui-lib and ThemeProvider/ each bundle their own)
import { ThemeProvider, createTheme, defaultLightTheme, openuiChatLibrary } from '@openuidev/react-ui';
import { isDark, onThemeChange } from '../theme.ts';

// OpenUI's stylesheet (copied next to the bundle by scripts/build-web.ts), linked once.
function linkStyles(): void {
  if (document.querySelector('link[data-openui]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/dist/openui.css';
  link.dataset.openui = '';
  document.head.append(link);
}

const tint = (name: string): string => `color-mix(in srgb, var(--color-${name}) 10%, transparent)`;

// The dashboard's look, as OpenUI theme tokens. Its colors come from the page's own variables, which flip with
// the page (light or dark) by themselves. background is the page behind a card (chart dots and tracks take it)
// and foreground is a card's own surface. textAccentPrimary is the text on an accent fill (a primary button).
const colours = {
  background: 'var(--color-bg)',
  foreground: 'var(--color-panel)',
  popoverBackground: 'var(--color-panel-2)',
  textNeutralPrimary: 'var(--color-ink)',
  textNeutralSecondary: 'var(--color-dim)',
  textNeutralTertiary: 'var(--color-faint)',
  textAccentPrimary: 'var(--color-on-accent)',
  textBrand: 'var(--color-accent)',
  textNeutralLink: 'var(--color-accent)',
  interactiveAccentDefault: 'var(--color-accent)',
  interactiveAccentHover: 'var(--color-accent-hover)',
  interactiveAccentPressed: 'var(--color-accent-dim)',
  borderDefault: 'var(--color-line)',
  borderInteractive: 'var(--color-line-2)',
  borderAccent: 'var(--color-accent)',
  // what it says about something: the app's own status colours
  textInfoPrimary: 'var(--color-ice)',
  textSuccessPrimary: 'var(--color-ok)',
  textAlertPrimary: 'var(--color-amber)',
  textDangerPrimary: 'var(--color-red)',
  infoBackground: tint('ice'),
  successBackground: tint('ok'),
  alertBackground: tint('amber'),
  dangerBackground: tint('red'),
  borderInfoEmphasis: 'var(--color-ice)',
  borderSuccessEmphasis: 'var(--color-ok)',
  borderAlertEmphasis: 'var(--color-amber)',
  borderDangerEmphasis: 'var(--color-red)',
};

// Its type is a list of whole "font" values with the family written in each, in sizes a step above the chat's: the same
// list, in the chat's own font (labels and numbers in the page's) and a step smaller.
const type = Object.fromEntries(
  Object.entries(defaultLightTheme).flatMap(([name, value]) => {
    const font = /^text(Body|Heading|Label|Numbers|Code)/.exec(name);
    if (!font || typeof value !== 'string') return [];
    if (name.endsWith('LetterSpacing')) return [[name, 'normal']];
    const m = /^(\d+) (\d+)px(\/[\d.]+) /.exec(value);
    if (!m) return [];
    const family = font[1] === 'Code' ? '--font-mono' : /Body|Heading/.test(font[1]!) ? '--font-chat' : '--font-sans';
    const size = Number(m[2]);
    return [[name, `${Number(m[1]) > 500 ? 600 : 400} ${size > 12 ? size - 2 : size}px${m[3]} var(${family})`]];
  }),
);
// cut stone: its corners go up to 48px, ours stop at 4
const corners = Object.fromEntries(
  ['Xs', 'S', 'M', 'L', 'Xl', '2xl', '3xl', '4xl', '5xl', '6xl', '7xl', '8xl', '9xl'].map((step, i) => [
    `radius${step}`,
    i < 2 ? 'var(--radius-ctl)' : 'var(--radius-box)',
  ]),
);
// Charts are painted with the temple's own pigments; on black, with lighter ones. OpenUI picks outward from the middle of
// the list: one series takes the fourth, two take the ones beside it.
//                   violet     laurel     teal/sky   blue/gold  ochre/clay gold/bone
const LIGHT_PAINT = ['#7b4b8a', '#4b7a4e', '#2b8594', '#1f5fae', '#b8432a', '#a97a1c'];
const DARK_PAINT = ['#b48cc4', '#93a763', '#7cb7e0', '#d6b36a', '#d0684a', '#cfc7b6'];
const themeOf = (paint: string[]) =>
  createTheme({
    ...colours,
    ...type,
    ...corners,
    fontCode: 'var(--font-mono)',
    // (its own axis settings would win over the weights above)
    fontVariationRegular: 'normal',
    fontVariationMedium: 'normal',
    defaultChartPalette: paint,
  });
export const richThemes = { light: themeOf(LIGHT_PAINT), dark: themeOf(DARK_PAINT) };

/** What an action on a rich answer sends back to the agent (as your next message). */
export function actionMessage(event: ActionEvent): string | null {
  if (event.type !== BuiltinActionType.ContinueConversation) return null;
  const form =
    event.formState && Object.keys(event.formState).length ? `\n\n(form: ${JSON.stringify(event.formState)})` : '';
  // (what the button carries: buttons with the same label tell apart by it)
  const context = event.params?.context;
  const about =
    context === undefined || context === null || context === ''
      ? ''
      : `\n\n(context: ${typeof context === 'string' ? context : JSON.stringify(context)})`;
  return `${event.humanFriendlyMessage || 'Continue'}${form}${about}`;
}

/** Light or dark as the page is now. OpenUI needs the mode too: the tints it computes itself (hover washes, sunken
 *  fills) are made from black in light and from white in dark. */
const useDark = (): boolean => useSyncExternalStore(onThemeChange, isDark);

export default function RichAnswer({
  code,
  streaming,
  onSend,
}: {
  code: string;
  streaming: boolean;
  onSend: (text: string) => void;
}) {
  linkStyles();
  const dark = useDark();
  const onAction = useCallback(
    (event: ActionEvent) => {
      if (event.type === BuiltinActionType.OpenUrl) {
        const url = event.params?.url;
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener');
        return;
      }
      const text = actionMessage(event);
      if (text) onSend(text);
    },
    [onSend],
  );
  return (
    <ThemeProvider
      mode={dark ? 'dark' : 'light'}
      lightTheme={richThemes.light}
      darkTheme={richThemes.dark}
      cssSelector=".oc-rich"
    >
      <div className="oc-rich text-[14px]">
        <Renderer response={code} library={openuiChatLibrary} isStreaming={streaming} onAction={onAction} />
      </div>
    </ThemeProvider>
  );
}
