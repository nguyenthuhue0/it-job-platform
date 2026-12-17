import apiClient from '@/services/apiClient';
import socketService from '@/services/socketService';
import { getToken } from '@/utils/authStorage';
import { useCallback, useEffect, useRef, useState } from 'react';

export const MESSAGES_READ_EVENT = 'messages:read';

/** Tell the sidebar badge that some messages were just marked as read. */
export const notifyMessagesRead = () => window.dispatchEvent(new Event(MESSAGES_READ_EVENT));

/**
 * Unread chat-message count for the sidebar "Tin nhắn" badge.
 * Kept in sync on every page: refetches when a message arrives over the socket
 * and when the Messages page marks messages as read.
 */
export default function useUnreadMessages() {
  const [count, setCount] = useState(0);
  const timer = useRef(null);

  const fetchCount = useCallback(async () => {
    try {
      const res = await apiClient.get('/messages/unread-count');
      if (res?.success) setCount(res.data?.count ?? res.count ?? 0);
    } catch {
      // badge is best-effort
    }
  }, []);

  // small delay: the open chat marks an incoming message as read shortly after it arrives
  const refetchSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(fetchCount, 800);
  }, [fetchCount]);

  useEffect(() => {
    fetchCount();
    const token = getToken();
    const socket = token ? socketService.connect(token) : null;
    socket?.on('new_message', refetchSoon);
    window.addEventListener(MESSAGES_READ_EVENT, refetchSoon);
    return () => {
      socket?.off('new_message', refetchSoon);
      window.removeEventListener(MESSAGES_READ_EVENT, refetchSoon);
      clearTimeout(timer.current);
    };
  }, [fetchCount, refetchSoon]);

  return count;
}
