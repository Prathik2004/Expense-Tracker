import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import {
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Model } from 'mongoose';
import { Server, Socket } from 'socket.io';
import { Session, SessionDocument } from '../schemas/session.schema';

interface JwtPayload {
  sub?: unknown;
  sessionId?: unknown;
}

export function userRoom(userId: string): string {
  return `user:${userId}`;
}

/** Reads the session JWT from the socket.io handshake (`auth.token` or a Bearer header). */
export function extractSocketToken(socket: Socket): string | null {
  const auth = socket.handshake.auth as Record<string, unknown> | undefined;
  if (typeof auth?.token === 'string' && auth.token.length > 0) {
    return auth.token.replace(/^Bearer\s+/i, '');
  }
  const header = socket.handshake.headers?.authorization;
  const match =
    typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  return match ? match[1] : null;
}

/**
 * Real-time sync. Every connection must present a valid, unrevoked session
 * JWT; the socket then joins only its own user's room. Clients can no longer
 * choose which room they listen to.
 */
@WebSocketGateway({ cors: { origin: true, credentials: true } })
export class EventsGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(EventsGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwtService: JwtService,
    @InjectModel(Session.name)
    private readonly sessionModel: Model<SessionDocument>,
  ) {}

  afterInit(server: Server): void {
    server.use((socket, next) => {
      this.authenticate(socket).then(
        (userId) => {
          if (!userId) {
            next(new Error('unauthorized'));
            return;
          }
          (socket.data as { userId?: string }).userId = userId;
          next();
        },
        () => next(new Error('unauthorized')),
      );
    });
  }

  /** Returns the authenticated user id, or null when the handshake is not trusted. */
  async authenticate(socket: Socket): Promise<string | null> {
    const token = extractSocketToken(socket);
    if (!token) return null;
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      return null;
    }
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.sessionId !== 'string'
    ) {
      return null;
    }
    const session = await this.sessionModel.exists({
      sessionId: payload.sessionId,
      isValid: true,
    });
    return session ? payload.sub : null;
  }

  async handleConnection(client: Socket): Promise<void> {
    const userId = (client.data as { userId?: string }).userId;
    if (!userId) {
      client.disconnect(true);
      return;
    }
    await client.join(userRoom(userId));
  }

  /** Kept for older clients. The payload is ignored: a socket only ever joins its own room. */
  @SubscribeMessage('join_room')
  async handleJoinRoom(@ConnectedSocket() client: Socket): Promise<void> {
    const userId = (client.data as { userId?: string }).userId;
    if (userId) await client.join(userRoom(userId));
  }

  /** Called by other services to push an event to one user's connected devices. */
  emitToUser(userId: string, event: string, data: unknown): void {
    this.server.to(userRoom(String(userId))).emit(event, data);
  }
}
