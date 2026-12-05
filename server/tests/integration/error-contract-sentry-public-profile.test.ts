import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import app from '../../app';
import env from '../../config/env.config';
import publicService from '../../services/public.service';
import profileService from '../../services/profile.service';
import roleService from '../../services/role.service';
import profileController from '../../controllers/profile.controller';
import { getRoles, createRole, updateRole, deleteRole } from '../../controllers/role.controller';
import errorHandlerMiddleware from '../../middleware/errorHandler.middleware';

vi.mock('../../services/public.service', () => ({
  default: {
    getPublicUserShifts: vi.fn(),
  },
}));

vi.mock('../../services/profile.service', () => ({
  default: {
    getStaffReplacementStats: vi.fn(),
    getStaffServiceStats: vi.fn(),
    getAccountRecentActivity: vi.fn(),
  },
}));

vi.mock('../../services/role.service', () => ({
  default: {
    getRoles: vi.fn(),
    createRole: vi.fn(),
    updateRole: vi.fn(),
    deleteRole: vi.fn(),
  },
}));

describe('Error Contract Standardization (F-02) - Sentry, Public, Profile & Role', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('POST /api/sentry/tunnel', () => {
    it('ante fallo interno en entorno no-local responde 500 SIN details ni error crudo', async () => {
      const isLocalSpy = vi.spyOn(env, 'isLocal', 'get').mockReturnValue(false);

      try {
        const response = await request(app)
          .post('/api/sentry/tunnel')
          .send('{invalid-json');

        expect(response.status).toBe(500);
        expect(response.body).not.toHaveProperty('details');
        expect(response.body).not.toHaveProperty('error');
        expect(response.body.success).toBe(false);
        expect(response.body.message).toBe('Tunnel failed');
      } finally {
        isLocalSpy.mockRestore();
      }
    });
  });

  describe('GET /api/public/shifts', () => {
    it('rechaza NoSQL injection ?userId[$ne]=x con 400', async () => {
      const response = await request(app)
        .get('/api/public/shifts?userId[$ne]=x');

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body).not.toHaveProperty('error');
    });

    it('rechaza userId que no es ObjectId válido con 400', async () => {
      const response = await request(app)
        .get('/api/public/shifts?userId=not-a-valid-objectid');

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
    });

    it('ante error interno responde 500 SIN propiedad error cruda', async () => {
      (publicService.getPublicUserShifts as any).mockRejectedValue(
        new Error('DB connection crashed internally')
      );

      const response = await request(app)
        .get('/api/public/shifts?userId=507f1f77bcf86cd799439011');

      expect(response.status).toBe(500);
      expect(response.body.success).toBe(false);
      expect(response.body).not.toHaveProperty('error');
      expect(response.body).not.toHaveProperty('details');
    });
  });

  describe('Profile & Role Controllers Error Contract', () => {
    const buildTestApp = () => {
      const testApp = express();
      testApp.use(express.json());
      testApp.use((req, _res, next) => {
        (req as any).staff = { id: '507f1f77bcf86cd799439011', roleId: { level: 10 } };
        (req as any).account = { id: '507f1f77bcf86cd799439012' };
        next();
      });
      testApp.get('/profile/replacements', profileController.getReplacementStats as any);
      testApp.get('/profile/services', profileController.getServiceStats as any);
      testApp.get('/profile/activity', profileController.getRecentActivity as any);
      testApp.get('/roles', getRoles as any);
      testApp.post('/roles', createRole as any);
      testApp.put('/roles/:id', updateRole as any);
      testApp.delete('/roles/:id', deleteRole as any);
      testApp.use(errorHandlerMiddleware);
      return testApp;
    };

    it('profile endpoints ante error interno responden sin propiedad error cruda', async () => {
      const testApp = buildTestApp();
      (profileService.getStaffReplacementStats as any).mockRejectedValue(new Error('Internal profile err'));
      (profileService.getStaffServiceStats as any).mockRejectedValue(new Error('Internal service err'));
      (profileService.getAccountRecentActivity as any).mockRejectedValue(new Error('Internal activity err'));

      for (const path of ['/profile/replacements', '/profile/services', '/profile/activity']) {
        const res = await request(testApp).get(path);
        expect(res.status).toBe(500);
        expect(res.body.success).toBe(false);
        expect(res.body).not.toHaveProperty('error');
        expect(res.body).not.toHaveProperty('details');
      }
    });

    it('role endpoints ante error responden { success: false, message } sin propiedad error cruda', async () => {
      const testApp = buildTestApp();
      (roleService.getRoles as any).mockRejectedValue(new Error('Role read err'));
      (roleService.createRole as any).mockRejectedValue(new Error('Role create err'));
      (roleService.updateRole as any).mockRejectedValue(new Error('Role update err'));
      (roleService.deleteRole as any).mockRejectedValue(new Error('Role delete err'));

      const r1 = await request(testApp).get('/roles');
      const r2 = await request(testApp).post('/roles').send({ name: 'Test' });
      const r3 = await request(testApp).put('/roles/507f1f77bcf86cd799439011').send({ name: 'Test' });
      const r4 = await request(testApp).delete('/roles/507f1f77bcf86cd799439011');

      for (const res of [r1, r2, r3, r4]) {
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(res.body.success).toBe(false);
        expect(res.body).not.toHaveProperty('error');
        expect(res.body).not.toHaveProperty('details');
      }
    });
  });
});
