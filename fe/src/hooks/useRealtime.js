import socketService from '@/services/socketService';
import { getToken } from '@/utils/authStorage';
import { emitDataChanged } from '@/utils/liveEvents';
import { useEffect, useRef } from 'react';

/** One socket per logged-in layout: forwards data changes and new notifications. */
export default function useRealtime(onNotification) {
  const callback = useRef(onNotification);
  useEffect(() => {
    callback.current = onNotification;
  });

  useEffect(() => {
    const token = getToken();
    if (!token) return undefined;
    const socket = socketService.connect(token);
    const onChange = (e) => emitDataChanged(e?.path);
    const onNotify = (n) => callback.current?.(n);
    socket.on('data_changed', onChange);
    socket.on('notification', onNotify);
    return () => {
      socket.off('data_changed', onChange);
      socket.off('notification', onNotify);
    };
  }, []);
}
