import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { ScoreContextSelection } from '@local-score/engine';
import type { PlayerHandle, PracticeState } from '../PlayerPane';
import type { RecordingPlayback } from '../recording-playback';
import { sameScoreSelection } from '../score-context';
import { errorMessage } from '../state';
import type { Translate } from '../ui';

interface Request<Id> {
  player: PlayerHandle;
  fromSelection: boolean;
  passage?: { id: Id; selection: ScoreContextSelection };
}

interface Options<Id> {
  player: RefObject<PlayerHandle | null>;
  busy: RefObject<boolean>;
  mounted: RefObject<boolean>;
  recording: RecordingPlayback;
  t: Translate;
  passages: { id: Id; selection?: ScoreContextSelection }[];
  available: boolean;
  onError(message: string): void;
  onSettled?(practice?: PracticeState): void;
}

export function usePassagePlayback<Id extends string | number>({ player, busy, mounted, recording, passages, available, t, onError, onSettled }: Options<Id>) {
  const pending = useRef<Request<Id> | undefined>(undefined);
  const source = useRef<Request<Id> | undefined>(undefined);
  const [starting, setStarting] = useState<Request<Id>>();
  const [playing, setPlaying] = useState<ScoreContextSelection>();

  const cancel = () => {
    pending.current = undefined;
    source.current = undefined;
    setStarting(undefined);
  };
  const pause = () => {
    cancel();
    player.current?.pause();
  };
  useLayoutEffect(() => {
    const owner = source.current;
    if (!owner?.passage) return;
    const { id, selection } = owner.passage;
    const current = passages.find(item => item.id === id);
    if (available && player.current === owner.player && sameScoreSelection(current?.selection, selection)) return;
    source.current = undefined;
    if (pending.current === owner) {
      pending.current = undefined;
      setStarting(undefined);
      owner.player.pause();
    } else if (sameScoreSelection(playing, selection)) owner.player.pause();
  }, [available, passages, player, playing]);

  const loop = async (selection?: ScoreContextSelection, speed?: number, passage?: Request<Id>['passage']) => {
    const current = player.current;
    if (busy.current || pending.current) return false;
    if (!current) {
      onError(t('曲谱尚未就绪，请稍后重试。', 'The score is not ready. Try again shortly.'));
      return false;
    }
    const request = { player: current, passage, fromSelection: !selection };
    pending.current = request;
    source.current = passage ? request : undefined;
    setStarting(request);
    onError('');
    const ownsRequest = () => mounted.current && pending.current === request && current === player.current;
    try {
      recording.select('score');
      if (speed === undefined) await current.playContextSelectionLoop(selection);
      else await current.playContextSelectionLoop(selection, speed);
      return ownsRequest();
    } catch (cause) {
      if (source.current === request) source.current = undefined;
      if (ownsRequest()) onError(errorMessage(cause));
      return false;
    } finally {
      // A cancelled request may finish after another passage started.
      if (pending.current === request) {
        pending.current = undefined;
        if (mounted.current) {
          setStarting(undefined);
          if (current === player.current) onSettled?.(current.currentPractice());
        }
      }
    }
  };

  const playingId = playing && passages.find(item => sameScoreSelection(item.selection, playing))?.id;
  const toggle = (id: Id) => {
    const selection = passages.find(item => item.id === id)?.selection;
    if (!available || !selection || busy.current || (pending.current && !pending.current.passage)) return;
    const stopping = pending.current?.passage?.id === id || playingId === id;
    if (pending.current || stopping) pause();
    if (!stopping) return loop(selection, undefined, { id, selection });
  };
  return { loop, pause, cancel, pending, starting, playing, setPlaying, audition: { playingId, startingId: starting?.passage?.id, toggle } };
}
