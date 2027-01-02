// The actions under a message in an agent chat (where they go: versions.ts). Under your message: the < 2/3 > arrows
// when it was changed, Copy and Edit. Under the end of its answer: Copy, Regenerate, Fork from here and the arrows when
// it was asked for again. The newest turn's actions, and arrows, always show; the others when you point at the message.
// EditMessage takes your message's place while you change it.
import { useLayoutEffect, useRef, useState } from 'react';
import { copy } from '../core.ts';
import { fitTextarea } from '../autosize.ts';
import { Icon } from '../ui/react.tsx';
import { Button, IconButton } from '../ui/button.tsx';
import type { ChatForkInfo } from '../../shared/types.ts';
import type { Variant } from './parts.tsx';
import type { MessageBar } from './versions.ts';

export interface MessageBarActions {
  onEdit: (seq: number) => void;
  onRegenerate: (seq: number) => void;
  onFork: (upto: number | undefined) => void;
  onVersion: (fork: ChatForkInfo, version: number) => void;
  /** another version is on its way: the arrows wait for it */
  switching?: boolean;
}

/** < 2/3 >: which version shows, and the way to the others. */
function Versions({
  fork,
  onVersion,
  switching = false,
}: {
  fork: ChatForkInfo;
  onVersion: MessageBarActions['onVersion'];
  switching?: boolean;
}) {
  const { current, count } = fork;
  return (
    <span className="msg-versions inline-flex items-center text-[12px] text-dim tabular-nums" role="group">
      <IconButton
        variant="quiet"
        className="msg-version-prev"
        title="Previous version"
        aria-label="Previous version"
        disabled={switching || current <= 0}
        onClick={() => onVersion(fork, current - 1)}
      >
        <Icon name="chevron-left" size={14} />
      </IconButton>
      <span className="min-w-[3ch] px-0.5 text-center" aria-live="polite" title={`Version ${current + 1} of ${count}`}>
        {`${current + 1}/${count}`}
      </span>
      <IconButton
        variant="quiet"
        className="msg-version-next"
        title="Next version"
        aria-label="Next version"
        disabled={switching || current >= count - 1}
        onClick={() => onVersion(fork, current + 1)}
      >
        <Icon name="chevron-right" size={14} />
      </IconButton>
    </span>
  );
}

export function MessageBarView({ bar, variant, ...act }: { bar: MessageBar; variant: Variant } & MessageBarActions) {
  const mine = bar.kind === 'user';
  const always = bar.last || !!bar.fork;
  const again = (
    <IconButton
      key="again"
      variant="quiet"
      className="msg-regenerate"
      title={mine ? 'Ask again: send this message again' : 'Regenerate: a new answer to your message'}
      aria-label="Regenerate"
      onClick={() => act.onRegenerate(bar.seq)}
    >
      <Icon name="rotate-cw" size={15} />
    </IconButton>
  );
  const copyBtn = bar.text ? (
    <IconButton
      key="copy"
      variant="quiet"
      className="msg-copy"
      title="Copy"
      aria-label="Copy"
      onClick={() => copy(bar.text)}
    >
      <Icon name="copy" size={15} />
    </IconButton>
  ) : null;
  return (
    <div
      className={[
        'msg-bar flex items-center gap-0.5 transition-opacity duration-150 motion-reduce:transition-none',
        mine ? 'self-end' : 'self-start',
        // (pulled toward the message it is about, and not in the way of the next one)
        variant === 'full' ? '-mt-3.5 -mb-2' : '-mt-3 -mb-1.5',
        always ? '' : 'opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100',
      ].join(' ')}
    >
      {mine ? (
        <>
          {bar.fork ? <Versions fork={bar.fork} onVersion={act.onVersion} switching={act.switching} /> : null}
          {copyBtn}
          {bar.unanswered ? again : null}
          <IconButton
            variant="quiet"
            className="msg-edit-btn"
            title="Edit: change this message and send it again (what came after is kept as a version)"
            aria-label="Edit"
            onClick={() => act.onEdit(bar.seq)}
          >
            <Icon name="pencil" size={15} />
          </IconButton>
        </>
      ) : (
        <>
          {copyBtn}
          {again}
          <IconButton
            variant="quiet"
            className="msg-fork"
            title="Fork: a new chat with everything up to here"
            aria-label="Fork from here"
            onClick={() => act.onFork(bar.upto)}
          >
            <Icon name="git-branch" size={15} />
          </IconButton>
          {bar.fork ? <Versions fork={bar.fork} onVersion={act.onVersion} switching={act.switching} /> : null}
        </>
      )}
    </div>
  );
}

/** Your message, being changed: Enter sends it (Shift+Enter for a new line), Escape puts it back as it was. */
export function EditMessage({
  text,
  files,
  variant,
  onCancel,
  onSend,
}: {
  text: string;
  /** how many files it has attached (they go again with it) */
  files: number;
  variant: Variant;
  onCancel: () => void;
  onSend: (text: string) => void;
}) {
  const [value, setValue] = useState(text);
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const t = box.current;
    if (!t) return;
    fitTextarea(t);
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  }, []);
  const empty = !value.trim() && !files;
  return (
    <div
      className={`msg-editing flex w-full flex-col gap-2 self-end ${variant === 'full' ? 'max-w-[720px]' : ''}`}
      role="group"
      aria-label="Edit your message"
    >
      <textarea
        ref={box}
        className="font-chat max-h-[50vh] min-h-11.5 w-full resize-none"
        value={value}
        aria-label="Your message"
        onChange={(e) => {
          setValue(e.currentTarget.value);
          fitTextarea(e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            // (and not the chat window)
            e.stopPropagation();
            onCancel();
          } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (!empty) onSend(value);
          }
        }}
      />
      <div className="flex items-center justify-end gap-2">
        {files ? (
          <span className="hint mr-auto text-[12px]">
            {files === 1 ? 'Its file goes with it again' : `Its ${files} files go with it again`}
          </span>
        ) : null}
        <Button variant="ghost" size="small" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="small" disabled={empty} onClick={() => onSend(value)}>
          Send
        </Button>
      </div>
    </div>
  );
}
