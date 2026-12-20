import { isValidObjectId } from 'mongoose';
import { Server } from 'socket.io';
import { AuctionEvents, ProjectUpdate } from './auction-events';

export const projectRoom = (projectId: string) => `project:${projectId}`;

/**
 * Viewers join one Socket.IO room per project ("project:<id>"), so an update is sent only to the sockets
 * watching that project instead of being broadcast to everyone. Watching is public, like the project page.
 *
 * The server is created unattached: call io.attach(httpServer) after the HTTP server exists with the Express app
 * as its handler, so engine.io can intercept /socket.io requests before Express sees them.
 */
export function createSocketServer(): { io: Server; events: AuctionEvents } {
  const io = new Server({ path: '/socket.io', serveClient: false });

  io.on('connection', (socket) => {
    socket.on('project:watch', (projectId: unknown) => {
      if (typeof projectId === 'string' && isValidObjectId(projectId)) {
        void socket.join(projectRoom(projectId));
      }
    });
    socket.on('project:unwatch', (projectId: unknown) => {
      if (typeof projectId === 'string') {
        void socket.leave(projectRoom(projectId));
      }
    });
  });

  const emit = (event: string, update: ProjectUpdate) =>
    io.to(projectRoom(update.projectId)).emit(event, { ...update, emittedAt: Date.now() });

  return {
    io,
    events: {
      bidAccepted: (update) => emit('project:update', update),
      auctionClosed: (update) => emit('project:closed', update),
    },
  };
}
