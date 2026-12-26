import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

function distanceFromTop(message: HTMLElement, viewport: HTMLElement) {
  return message.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
}

export function useConversationScroll(open: boolean, newestMessage: string | undefined, loadingEarlier: boolean) {
  const chatScroll = useRef<HTMLDivElement>(null);
  const chatContent = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ message: HTMLElement; top: number; trigger?: HTMLButtonElement; following: boolean } | undefined>(undefined);
  const followMessages = useRef(true);
  const previousScrollTop = useRef(0);
  const previousLatestMessage = useRef(newestMessage);
  const [unreadMessages, setUnreadMessages] = useState(false);

  const scrollToLatest = useCallback(() => {
    followMessages.current = true;
    anchor.current = undefined;
    setUnreadMessages(false);
    const viewport = chatScroll.current;
    if (viewport) {
      viewport.scrollTop = viewport.scrollHeight;
      previousScrollTop.current = viewport.scrollTop;
    }
  }, []);

  function onScroll() {
    const viewport = chatScroll.current;
    // A collapsed panel reports zero height, which looks like the end of
    // the conversation even while the user is reading an earlier message.
    if (!open || !viewport) return;
    const { scrollHeight, scrollTop, clientHeight } = viewport;
    if (scrollHeight - scrollTop - clientHeight < 72) {
      followMessages.current = true;
      anchor.current = undefined;
      setUnreadMessages(false);
    } else if (scrollTop < previousScrollTop.current) {
      followMessages.current = false;
    }
    previousScrollTop.current = scrollTop;
    if (loadingEarlier && anchor.current) anchor.current.top = distanceFromTop(anchor.current.message, viewport);
  }

  function loadEarlier(trigger: HTMLButtonElement, request: () => void) {
    if (loadingEarlier || anchor.current) return;
    const viewport = chatScroll.current;
    const message = viewport?.querySelector<HTMLElement>('[data-message-id]');
    if (viewport && message) {
      anchor.current = {
        message, top: distanceFromTop(message, viewport), following: followMessages.current,
        trigger: document.activeElement === trigger ? trigger : undefined,
      };
      followMessages.current = false;
    }
    request();
  }

  // React can batch a cached page and the loading state into a single commit.
  // Measure the original row, not scrollHeight: a new reply can arrive at the
  // other end and Chromium may already have compensated for the inserted rows.
  useLayoutEffect(() => {
    const saved = anchor.current;
    if (!saved || loadingEarlier || !open) return;
    anchor.current = undefined;
    const viewport = chatScroll.current;
    if (!viewport?.contains(saved.message)) return;
    const lostTrigger = saved.trigger && !saved.trigger.isConnected && document.activeElement === document.body;
    if (lostTrigger) viewport.focus({ preventScroll: true });
    if (viewport.querySelector('[data-message-id]') === saved.message) {
      followMessages.current = saved.following;
      return;
    }
    const delta = distanceFromTop(saved.message, viewport) - saved.top;
    if (delta) viewport.scrollTop += delta;
    previousScrollTop.current = viewport.scrollTop;
    if (saved.trigger && document.activeElement === saved.trigger) {
      viewport.focus({ preventScroll: true });
    }
  });

  useEffect(() => {
    const isNewMessage = newestMessage && newestMessage !== previousLatestMessage.current;
    previousLatestMessage.current = newestMessage;
    if (followMessages.current && open) scrollToLatest();
    else if (isNewMessage) setUnreadMessages(true);
  }, [newestMessage, open, scrollToLatest]);

  useEffect(() => {
    if (!open || !chatScroll.current || !chatContent.current) return;
    const layout = new ResizeObserver(() => { if (followMessages.current) scrollToLatest(); });
    layout.observe(chatContent.current);
    layout.observe(chatScroll.current);
    return () => layout.disconnect();
  }, [open, scrollToLatest]);

  return { chatScroll, chatContent, unreadMessages, scrollToLatest, onScroll, loadEarlier };
}
