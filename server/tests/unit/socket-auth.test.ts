import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';
import http from 'http';
import jwt from 'jsonwebtoken';
import Account from '../../models/account.model';
import Staff from '../../models/staff.model';
import Service from '../../models/service.model';
import redis from '../../config/redis.config';
import { PORTAL_JWT_SECRET } from '../../services/pwa-auth.service';
import socketConfig, { socketAuthMiddleware } from '../../config/socket';

vi.mock('../../models/account.model');
vi.mock('../../models/staff.model');
vi.mock('../../models/service.model');
vi.mock('../../config/redis.config', () => ({
  default: {
    set: vi.fn().mockResolvedValue('OK'),
    get: vi.fn().mockResolvedValue(null),
    del: vi.fn().mockResolvedValue(1),
  },
}));

function mockStaffFindById(staffResult: unknown) {
  const populate = vi.fn().mockResolvedValue(staffResult);
  vi.mocked(Staff.findById).mockReturnValueOnce({
    populate,
    then: (resolve: (val: unknown) => unknown, reject?: (err: unknown) => unknown) =>
      Promise.resolve(staffResult).then(resolve, reject),
  } as any);
  return populate;
}

function createFakeSocket(id: string, request: Record<string, unknown>) {
  const emitter = new EventEmitter();
  const socket: any = Object.assign(emitter, {
    id,
    handshake: {
      address: '127.0.0.1',
      headers: { 'user-agent': 'Vitest' },
      auth: {},
    },
    request,
    join: vi.fn(),
    leave: vi.fn(),
  });
  return socket;
}

describe('Socket.IO Auth Middleware - Dual Desktop & PWA Authentication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ACCESS_TOKEN_SECRET = 'test_access_secret';
  });

  const mockAccount = {
    _id: 'acc-123',
    rut: '12.345.678-9',
    staffId: 'staff-admin-1',
    isActive: true,
  };

  const mockStaff = {
    _id: 'staff-admin-1',
    rut: '12.345.678-9',
    firstName: 'Jefa',
    lastName: 'Turno',
    isActive: true,
    isDeleted: false,
    roleId: {
      hasSystemAccess: true,
      level: 50,
      code: 'JEFE',
    },
  };

  const mockPwaStaff = {
    _id: 'staff-pwa-hon-1',
    rut: '18.765.432-1',
    firstName: 'Honorario',
    lastName: 'Pérez',
    contractType: 'HONORARIO',
    isActive: true,
    isDeleted: false,
  };

  it('rechaza con error 401 si no se envía ningún token ni cookie', async () => {
    const mockSocket: any = {
      id: 'socket-1',
      handshake: {
        auth: {},
        headers: {},
      },
      request: {},
    };

    const next = vi.fn();
    await socketAuthMiddleware(mockSocket, next);

    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/401/);
  });

  it('autentica exitosamente a un usuario de escritorio con Bearer token en auth.token', async () => {
    const validToken = jwt.sign({ id: 'acc-123' }, 'test_access_secret');

    vi.mocked(Account.findById).mockResolvedValueOnce(mockAccount as any);
    const populateSpy = mockStaffFindById(mockStaff);

    const mockSocket: any = {
      id: 'socket-desktop-1',
      handshake: {
        auth: { token: validToken },
        headers: {},
      },
      request: {},
    };

    const next = vi.fn();
    await socketAuthMiddleware(mockSocket, next);

    expect(populateSpy).toHaveBeenCalledWith('roleId');
    expect(next).toHaveBeenCalledWith();
    expect(mockSocket.request.account).toBeDefined();
    expect(mockSocket.request.account.id).toBe('acc-123');
    expect(mockSocket.request.staff).toBeDefined();
  });

  it('rechaza handshake desktop con 401 si staff es null', async () => {
    const validToken = jwt.sign({ id: 'acc-123' }, 'test_access_secret');

    vi.mocked(Account.findById).mockResolvedValueOnce(mockAccount as any);
    mockStaffFindById(null);

    const mockSocket: any = {
      id: 'socket-desktop-null-staff',
      handshake: { auth: { token: validToken }, headers: {} },
      request: {},
    };

    const next = vi.fn();
    await socketAuthMiddleware(mockSocket, next);

    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/401/);
  });

  it('rechaza handshake desktop con 401 si staff.isDeleted es true', async () => {
    const validToken = jwt.sign({ id: 'acc-123' }, 'test_access_secret');

    vi.mocked(Account.findById).mockResolvedValueOnce(mockAccount as any);
    mockStaffFindById({ ...mockStaff, isDeleted: true });

    const mockSocket: any = {
      id: 'socket-desktop-deleted',
      handshake: { auth: { token: validToken }, headers: {} },
      request: {},
    };

    const next = vi.fn();
    await socketAuthMiddleware(mockSocket, next);

    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/401/);
  });

  it('rechaza handshake desktop con 401 si staff.isActive es false', async () => {
    const validToken = jwt.sign({ id: 'acc-123' }, 'test_access_secret');

    vi.mocked(Account.findById).mockResolvedValueOnce(mockAccount as any);
    mockStaffFindById({ ...mockStaff, isActive: false });

    const mockSocket: any = {
      id: 'socket-desktop-inactive-staff',
      handshake: { auth: { token: validToken }, headers: {} },
      request: {},
    };

    const next = vi.fn();
    await socketAuthMiddleware(mockSocket, next);

    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/401/);
  });

  it('rechaza handshake desktop con 401 si roleId.hasSystemAccess es false', async () => {
    const validToken = jwt.sign({ id: 'acc-123' }, 'test_access_secret');

    vi.mocked(Account.findById).mockResolvedValueOnce(mockAccount as any);
    mockStaffFindById({
      ...mockStaff,
      roleId: { hasSystemAccess: false, level: 10, code: 'FUNCIONARIO' },
    });

    const mockSocket: any = {
      id: 'socket-desktop-no-access',
      handshake: { auth: { token: validToken }, headers: {} },
      request: {},
    };

    const next = vi.fn();
    await socketAuthMiddleware(mockSocket, next);

    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/401/);
  });

  it('autentica exitosamente a un funcionario PWA mediante cookie zuriapp_pwa_session', async () => {
    const pwaToken = jwt.sign(
      { staffId: 'staff-pwa-hon-1', rut: '18.765.432-1' },
      PORTAL_JWT_SECRET
    );

    vi.mocked(Staff.findById).mockResolvedValueOnce(mockPwaStaff as any);

    const mockSocket: any = {
      id: 'socket-pwa-1',
      handshake: {
        auth: {},
        headers: {
          cookie: `other=123; zuriapp_pwa_session=${pwaToken}; foo=bar`,
        },
      },
      request: {},
    };

    const next = vi.fn();
    await socketAuthMiddleware(mockSocket, next);

    expect(next).toHaveBeenCalledWith();
    expect(mockSocket.request.staff).toBeDefined();
    expect(mockSocket.request.staff._id).toBe('staff-pwa-hon-1');
    expect(mockSocket.request.isPortalUser).toBe(true);
  });

  it('autentica exitosamente a un funcionario PWA con pwaToken en auth.pwaToken', async () => {
    const pwaToken = jwt.sign(
      { staffId: 'staff-pwa-hon-1', rut: '18.765.432-1' },
      PORTAL_JWT_SECRET
    );

    vi.mocked(Staff.findById).mockResolvedValueOnce(mockPwaStaff as any);

    const mockSocket: any = {
      id: 'socket-pwa-2',
      handshake: {
        auth: { pwaToken },
        headers: {},
      },
      request: {},
    };

    const next = vi.fn();
    await socketAuthMiddleware(mockSocket, next);

    expect(next).toHaveBeenCalledWith();
    expect(mockSocket.request.staff).toBeDefined();
    expect(mockSocket.request.staff._id).toBe('staff-pwa-hon-1');
    expect(mockSocket.request.isPortalUser).toBe(true);
  });
});

describe('Socket.IO Room Isolation & join:service Authorization', () => {
  let connectionHandler: (socket: any) => Promise<void>;

  beforeEach(() => {
    vi.clearAllMocks();
    const httpServer = http.createServer();
    const io = socketConfig.init(httpServer, 'http://localhost:5173');
    const listeners = io.listeners('connection');
    connectionHandler = listeners[0] as (socket: any) => Promise<void>;
  });

  it('PWA HONORARIO con preferredServices se une solo a staff:{id} y honorario:offers, y rechaza join:service', async () => {
    const pwaSocket = createFakeSocket('socket-pwa-hon', {
      isPortalUser: true,
      staff: {
        _id: 'staff-pwa-hon-1',
        contractType: 'HONORARIO',
        notificationPreferences: {
          preferredServices: ['srv-1'],
        },
      },
    });

    await connectionHandler(pwaSocket);

    expect(pwaSocket.join).toHaveBeenCalledWith('staff:staff-pwa-hon-1');
    expect(pwaSocket.join).toHaveBeenCalledWith('honorario:offers');
    expect(pwaSocket.join).not.toHaveBeenCalledWith('service:srv-1');
    expect(pwaSocket.join).not.toHaveBeenCalledWith('desktop:all');
    expect(pwaSocket.join).not.toHaveBeenCalledWith('hospital:all');
    expect(Service.find).not.toHaveBeenCalled();

    // Intento de escalación vía join:service debe ser bloqueado
    pwaSocket.emit('join:service', 'srv-1');
    expect(pwaSocket.join).not.toHaveBeenCalledWith('service:srv-1');
  });

  it('Desktop jefe de srv-1 se une a staff:{id}, desktop:all y service:srv-1, registra sesión y bloquea otros servicios', async () => {
    vi.mocked(Service.find).mockReturnValueOnce({
      select: vi.fn().mockResolvedValueOnce([{ _id: 'srv-1' }]),
    } as any);

    const desktopSocket = createFakeSocket('socket-desktop-jefe', {
      isPortalUser: false,
      account: { id: 'acc-123', rut: '12.345.678-9', name: 'Jefa Turno' },
      staff: {
        _id: 'staff-admin-1',
        roleId: { hasSystemAccess: true, level: 50, code: 'JEFE' },
      },
    });

    await connectionHandler(desktopSocket);

    expect(desktopSocket.join).toHaveBeenCalledWith('staff:staff-admin-1');
    expect(desktopSocket.join).toHaveBeenCalledWith('desktop:all');
    expect(desktopSocket.join).toHaveBeenCalledWith('service:srv-1');
    expect(desktopSocket.join).not.toHaveBeenCalledWith('hospital:all');
    expect(desktopSocket.join).not.toHaveBeenCalledWith('honorario:offers');
    expect(redis.set).toHaveBeenCalledWith(
      'active_session:acc-123',
      expect.any(String),
      'EX',
      86400
    );

    // Intento de unirse a un servicio sin jefatura debe ser denegado
    desktopSocket.emit('join:service', 'srv-otro');
    expect(desktopSocket.join).not.toHaveBeenCalledWith('service:srv-otro');
  });

  it('Desktop Admin se une a staff:{id}, desktop:all y hospital:all y puede hacer join:service', async () => {
    vi.mocked(Service.find).mockReturnValueOnce({
      select: vi.fn().mockResolvedValueOnce([]),
    } as any);

    const adminSocket = createFakeSocket('socket-desktop-admin', {
      isPortalUser: false,
      account: { id: 'acc-admin', rut: '11.111.111-1', name: 'Admin' },
      staff: {
        _id: 'staff-super-1',
        roleId: { hasSystemAccess: true, level: 100, code: 'ADMIN' },
      },
    });

    await connectionHandler(adminSocket);

    expect(adminSocket.join).toHaveBeenCalledWith('staff:staff-super-1');
    expect(adminSocket.join).toHaveBeenCalledWith('desktop:all');
    expect(adminSocket.join).toHaveBeenCalledWith('hospital:all');

    adminSocket.emit('join:service', 'srv-uci');
    expect(adminSocket.join).toHaveBeenCalledWith('service:srv-uci');
  });
});
