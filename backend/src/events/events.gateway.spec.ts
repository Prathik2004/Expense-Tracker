import { JwtService } from '@nestjs/jwt';
import { Model } from 'mongoose';
import type { Server, Socket } from 'socket.io';
import { SessionDocument } from '../schemas/session.schema';
import { EventsGateway, userRoom } from './events.gateway';

const SECRET = 'test-secret-that-is-long-enough-123456';
const USER_ID = '64b7f0c2a1b2c3d4e5f60718';

function setup(sessionValid = true) {
  const jwtService = new JwtService({ secret: SECRET });
  const exists = jest
    .fn()
    .mockResolvedValue(sessionValid ? { _id: 'session' } : null);
  const sessionModel = { exists } as unknown as Model<SessionDocument>;
  const gateway = new EventsGateway(jwtService, sessionModel);
  return { gateway, jwtService, exists };
}

function socketWith(
  auth: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  const join = jest.fn().mockResolvedValue(undefined);
  const disconnect = jest.fn();
  const socket = {
    handshake: { auth, headers },
    data: {} as Record<string, unknown>,
    join,
    disconnect,
  };
  return {
    socket: socket as unknown as Socket,
    join,
    disconnect,
    data: socket.data,
  };
}

/** Runs the handshake middleware the gateway installs in afterInit. */
async function runMiddleware(gateway: EventsGateway, socket: Socket) {
  let middleware!: (s: Socket, next: (err?: Error) => void) => void;
  gateway.afterInit({
    use: (fn: typeof middleware) => {
      middleware = fn;
    },
  } as unknown as Server);
  return new Promise<Error | undefined>((resolve) =>
    middleware(socket, resolve),
  );
}

describe('EventsGateway authentication', () => {
  it('accepts a valid session token and joins only that user’s room', async () => {
    const { gateway, jwtService, exists } = setup();
    const token = jwtService.sign({ sub: USER_ID, sessionId: 's1' });
    const { socket, join, data } = socketWith({ token });

    expect(await runMiddleware(gateway, socket)).toBeUndefined();
    expect(exists).toHaveBeenCalledWith({ sessionId: 's1', isValid: true });
    expect(data.userId).toBe(USER_ID);

    await gateway.handleConnection(socket);
    expect(join).toHaveBeenCalledWith(userRoom(USER_ID));
  });

  it('accepts the token from an Authorization header', async () => {
    const { gateway, jwtService } = setup();
    const token = jwtService.sign({ sub: USER_ID, sessionId: 's1' });
    const { socket } = socketWith({}, { authorization: `Bearer ${token}` });
    expect(await runMiddleware(gateway, socket)).toBeUndefined();
  });

  it.each([
    ['no token', {}],
    ['a malformed token', { token: 'not-a-jwt' }],
    [
      'a token signed with another secret',
      {
        token: new JwtService({ secret: 'secret' }).sign({
          sub: USER_ID,
          sessionId: 's1',
        }),
      },
    ],
  ])('rejects %s', async (_label, auth) => {
    const { gateway } = setup();
    const { socket } = socketWith(auth);
    expect((await runMiddleware(gateway, socket))?.message).toBe(
      'unauthorized',
    );
  });

  it('rejects a revoked session', async () => {
    const { gateway, jwtService } = setup(false);
    const token = jwtService.sign({ sub: USER_ID, sessionId: 'revoked' });
    const { socket } = socketWith({ token });
    expect((await runMiddleware(gateway, socket))?.message).toBe(
      'unauthorized',
    );
  });

  it('disconnects a socket that reached handleConnection without a user', async () => {
    const { gateway } = setup();
    const { socket, join, disconnect } = socketWith();
    await gateway.handleConnection(socket);
    expect(disconnect).toHaveBeenCalledWith(true);
    expect(join).not.toHaveBeenCalled();
  });

  it('ignores the room requested in join_room', async () => {
    const { gateway } = setup();
    const { socket, join, data } = socketWith();
    data.userId = USER_ID;
    await gateway.handleJoinRoom(socket);
    expect(join).toHaveBeenCalledTimes(1);
    expect(join).toHaveBeenCalledWith(userRoom(USER_ID));
  });

  it('emits to the user room', () => {
    const { gateway } = setup();
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    gateway.server = { to } as unknown as Server;
    gateway.emitToUser(USER_ID, 'transaction_added', { id: 1 });
    expect(to).toHaveBeenCalledWith(`user:${USER_ID}`);
    expect(emit).toHaveBeenCalledWith('transaction_added', { id: 1 });
  });
});
