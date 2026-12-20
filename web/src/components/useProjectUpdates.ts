import { useEffect } from 'react';
import { io } from 'socket.io-client';
import type { ProjectSummary } from '../types';

/** Joins the project's Socket.IO room and calls onUpdate for every new bid and for the closing result. */
export function useProjectUpdates(projectId: string | undefined, onUpdate: (summary: ProjectSummary) => void) {
  useEffect(() => {
    if (!projectId) return;
    const socket = io({ path: '/socket.io', transports: ['websocket'] });
    socket.on('connect', () => socket.emit('project:watch', projectId));
    socket.on('project:update', onUpdate);
    socket.on('project:closed', onUpdate);
    return () => {
      socket.disconnect();
    };
  }, [projectId, onUpdate]);
}
