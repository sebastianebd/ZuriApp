import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import app from '../../app';
import { connect, closeDatabase, clearDatabase } from '../db-helper';
import Account from '../../models/account.model';
import Staff from '../../models/staff.model';
import Role from '../../models/role.model';
import Position from '../../models/position.model';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import bcrypt from 'bcrypt';

// Mock BullBoard
vi.mock('@bull-board/api', () => ({
  createBullBoard: vi.fn(),
}));

vi.mock('@bull-board/api/bullMQAdapter', () => {
  return {
    BullMQAdapter: class {
      setFormatter() {}
    }
  };
});

describe('Integration - AC-4: Auth Middleware Security & Atomic OTL', () => {
  beforeAll(async () => {
    await connect();
    process.env.ACCESS_TOKEN_SECRET = 'test-secret';
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('rejects access if the Account was hard-deleted (zombie token protection)', async () => {
    const role = await Role.create({
      name: 'Admin',
      code: 'ADM',
      description: 'Admin',
      hasSystemAccess: true,
    });

    const position = await Position.create({ name: 'Pos', position_code: 'POS' });

    const staff = await Staff.create({
      rut: '66666666-6',
      firstName: 'Zombie',
      lastName: 'User',
      roleId: role._id,
      positionId: position._id,
      email: 'test@test.com',
      contractType: 'CONTRATA',
      birthDate: new Date('1990-01-01'),
      address: 'Test Address',
      phone: '123456789',
      city: 'Santiago'
    });

    const token = jwt.sign(
      { id: staff._id },
      process.env.ACCESS_TOKEN_SECRET as string,
      { expiresIn: '1h' }
    );

    const res = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/Cuenta de usuario inactiva o eliminada/i);
  });

  it('returns 401 (not 403) when JWT is expired', async () => {
    const expiredToken = jwt.sign(
      { id: '507f1f77bcf86cd799439011' },
      process.env.ACCESS_TOKEN_SECRET as string,
      { expiresIn: -10 }
    );

    const res = await request(app)
      .get('/api/staff')
      .set('Authorization', `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      success: false,
      message: 'Token inválido o expirado',
    });
  });

  it('returns 401 (not 403) when JWT has invalid signature', async () => {
    const invalidSigToken = jwt.sign(
      { id: '507f1f77bcf86cd799439011' },
      'wrong-secret-key',
      { expiresIn: '1h' }
    );

    const res = await request(app)
      .get('/api/staff')
      .set('Authorization', `Bearer ${invalidSigToken}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      success: false,
      message: 'Token inválido o expirado',
    });
  });

  it('returns 403 when authenticated user role has hasSystemAccess=false', async () => {
    const roleNoAccess = await Role.create({
      name: 'No Access',
      code: 'NOACC',
      level: 10,
      hasSystemAccess: false,
      permissions: [],
    });
    const position = await Position.create({ name: 'Pos', position_code: 'POS2' });
    const staff = await Staff.create({
      rut: '77777777-7',
      firstName: 'No',
      lastName: 'Access',
      roleId: roleNoAccess._id,
      positionId: position._id,
      email: 'noaccess@test.com',
      contractType: 'CONTRATA',
      birthDate: new Date('1990-01-01'),
      address: 'Test Address',
      phone: '123456789',
      city: 'Santiago',
    });
    const account = await Account.create({
      staffId: staff._id,
      rut: staff.rut,
      isActive: true,
      password: 'hashedpassword',
    });

    const token = jwt.sign(
      { id: account._id.toString() },
      process.env.ACCESS_TOKEN_SECRET as string,
      { expiresIn: '1h' }
    );

    const res = await request(app)
      .get('/api/staff')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it('returns 403 when authenticated user lacks required RBAC permission', async () => {
    const limitedRole = await Role.create({
      name: 'Viewer',
      code: 'VIEWER',
      level: 20,
      hasSystemAccess: true,
      permissions: ['users.view'],
    });
    const position = await Position.create({ name: 'Pos', position_code: 'POS3' });
    const staff = await Staff.create({
      rut: '88888888-8',
      firstName: 'Limited',
      lastName: 'User',
      roleId: limitedRole._id,
      positionId: position._id,
      email: 'limited@test.com',
      contractType: 'CONTRATA',
      birthDate: new Date('1990-01-01'),
      address: 'Test Address',
      phone: '123456789',
      city: 'Santiago',
    });
    const account = await Account.create({
      staffId: staff._id,
      rut: staff.rut,
      isActive: true,
      password: 'hashedpassword',
    });

    const token = jwt.sign(
      { id: account._id.toString() },
      process.env.ACCESS_TOKEN_SECRET as string,
      { expiresIn: '1h' }
    );

    const res = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it('consumes One-Time Link atomically under concurrent POST /api/auth/reset-password requests (1x 200, 1x 400)', async () => {
    const role = await Role.create({
      name: 'Operator',
      code: 'OP',
      level: 30,
      hasSystemAccess: true,
      permissions: ['users.view'],
    });
    const position = await Position.create({ name: 'Pos', position_code: 'POS4' });
    const staff = await Staff.create({
      rut: '99999999-9',
      firstName: 'Otl',
      lastName: 'User',
      roleId: role._id,
      positionId: position._id,
      email: 'otl@test.com',
      contractType: 'CONTRATA',
      birthDate: new Date('1990-01-01'),
      address: 'Test Address',
      phone: '123456789',
      city: 'Santiago',
    });

    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');

    const account = await Account.create({
      staffId: staff._id,
      rut: staff.rut,
      isActive: false,
      resetPasswordToken: hashedToken,
      resetPasswordExpire: new Date(Date.now() + 60 * 60 * 1000),
    });

    const [res1, res2] = await Promise.all([
      request(app)
        .post('/api/auth/reset-password')
        .send({ token: rawToken, password: 'NewPassword1!' }),
      request(app)
        .post('/api/auth/reset-password')
        .send({ token: rawToken, password: 'NewPassword2!' }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);

    const updatedAccount = await Account.findById(account._id).select('+password +resetPasswordToken +resetPasswordExpire');
    expect(updatedAccount?.isActive).toBe(true);
    expect(updatedAccount?.resetPasswordToken).toBeUndefined();
    expect(updatedAccount?.resetPasswordExpire).toBeUndefined();
    expect(updatedAccount?.password).toBeTruthy();
    const matchesFirst = await bcrypt.compare('NewPassword1!', updatedAccount!.password!);
    const matchesSecond = await bcrypt.compare('NewPassword2!', updatedAccount!.password!);
    expect(matchesFirst || matchesSecond).toBe(true);
  });
});
