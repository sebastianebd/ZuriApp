import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import app from '../../app'
import Alert from '../../models/alert.model'
import Service from '../../models/service.model'
import socketService from '../../services/socket.service'

let currentAuthUser: any = {
  _id: 'staff-supervisor-1',
  firstName: 'Supervisor',
  lastName: 'Alertas',
  roleId: { level: 10, permissions: ['shifts.view', 'shifts.update'] },
}

vi.mock('../../middleware/authentication.middleware', () => ({
  default: (req: any, res: any, next: any) => {
    if (!currentAuthUser) {
      return res.status(401).json({ success: false, message: 'Token no provisto' })
    }
    req.staff = currentAuthUser
    req.account = { id: 'acc-1', staffId: currentAuthUser._id, name: 'Supervisor Test' }
    next()
  },
  requirePermission: (permission: string) => (req: any, res: any, next: any) => {
    if (!currentAuthUser) {
      return res.status(401).json({ success: false, message: 'No autenticado' })
    }
    if (
      currentAuthUser.roleId?.level === 100 ||
      currentAuthUser.roleId?.permissions?.includes(permission)
    ) {
      return next()
    }
    return res.status(403).json({ success: false, message: 'Permiso denegado' })
  },
  requireAdmin: (req: any, res: any, next: any) => {
    if (currentAuthUser?.roleId?.level === 100) return next()
    return res.status(403).json({ success: false, message: 'Admin requerido' })
  },
}))

vi.mock('../../services/socket.service', () => ({
  default: {
    emitAlertNew: vi.fn(),
    emitAlertAcknowledged: vi.fn(),
    emitAlertResolved: vi.fn(),
    emitDashboardInvalidated: vi.fn(),
    emitTurnUpdate: vi.fn(),
    emitHistoryUpdate: vi.fn(),
  },
}))

vi.mock('../../models/service.model', () => {
  return {
    SERVICE_AUDIT_FIELDS: [],
    default: {
      find: vi.fn(),
    },
  }
})

vi.mock('../../models/alert.model', () => {
  return {
    default: {
      find: vi.fn(),
      findById: vi.fn(),
      findByIdAndUpdate: vi.fn(),
      findOneAndUpdate: vi.fn(),
      findOne: vi.fn(),
      create: vi.fn(),
      countDocuments: vi.fn(),
    },
  }
})

describe('Alert Controller - Integration Tests (TDD RED)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentAuthUser = {
      _id: 'staff-supervisor-1',
      firstName: 'Supervisor',
      lastName: 'Alertas',
      roleId: { level: 10, permissions: ['shifts.view', 'shifts.update'] },
    };
    (Service.find as any).mockReturnValue({
      select: vi.fn().mockResolvedValue([{ _id: '507f1f77bcf86cd799439001' }]),
    })
  })

  describe('GET /api/alerts', () => {
    it('debería responder 200 OK con la lista de alertas y contadores agrupados', async () => {
      const mockAlerts = [
        {
          _id: 'alert-1',
          ruleId: 'NORM-01',
          severity: 'critical',
          category: 'normative',
          serviceId: '507f1f77bcf86cd799439001',
          message: 'Descanso insuficiente entre turnos',
          status: 'active',
          created_at: new Date(),
        },
        {
          _id: 'alert-2',
          ruleId: 'OPS-01',
          severity: 'medium',
          category: 'operational',
          serviceId: '507f1f77bcf86cd799439001',
          message: 'Déficit de dotación de enfermera',
          status: 'acknowledged',
          created_at: new Date(),
        },
      ];

      const queryMock: any = {
        populate: vi.fn(),
        sort: vi.fn(),
        limit: vi.fn(),
        lean: vi.fn().mockResolvedValue(mockAlerts),
      };
      queryMock.populate.mockReturnValue(queryMock);
      queryMock.sort.mockReturnValue(queryMock);
      queryMock.limit.mockReturnValue(queryMock);
      (Alert.find as any).mockReturnValue(queryMock);

      const res = await request(app).get('/api/alerts?serviceId=507f1f77bcf86cd799439001')

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.alerts.length).toBe(2)
      expect(res.body.data.countsBySeverity.critical).toBe(1)
      expect(res.body.data.countsBySeverity.medium).toBe(1)
      expect(res.body.data.unreadCount).toBe(1) // Solo 'active' cuenta como unread
    })

    it('debería responder 403 Forbidden si el usuario carece del permiso shifts.view', async () => {
      currentAuthUser = {
        _id: 'user-sin-perm',
        roleId: { level: 1, permissions: [] },
      }

      const res = await request(app).get('/api/alerts?serviceId=507f1f77bcf86cd799439001')
      expect(res.status).toBe(403)
    })

    it('debería permitir a un Administrador (level 100) ver alertas globales de todos los servicios sin filtro de servicio', async () => {
      currentAuthUser = {
        _id: 'admin-1',
        firstName: 'Admin',
        lastName: 'Global',
        roleId: { level: 100, permissions: [] },
      }

      const queryMock: any = {
        populate: vi.fn(),
        sort: vi.fn(),
        limit: vi.fn(),
        lean: vi.fn().mockResolvedValue([]),
      }
      queryMock.populate.mockReturnValue(queryMock);
      queryMock.sort.mockReturnValue(queryMock);
      queryMock.limit.mockReturnValue(queryMock);
      (Alert.find as any).mockReturnValue(queryMock)

      const res = await request(app).get('/api/alerts')

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      // Para admin sin serviceId en query, Alert.find NO debe restringir serviceId
      expect(Alert.find).toHaveBeenCalledWith(
        expect.not.objectContaining({ serviceId: expect.anything() }),
      )
    })

    it('debería acotar las alertas a los servicios asignados para Jefaturas/Supervisores (level < 100) sin serviceId', async () => {
      currentAuthUser = {
        _id: 'staff-supervisor-1',
        firstName: 'Supervisor',
        lastName: 'Urgencias',
        roleId: { level: 10, permissions: ['shifts.view'] },
      };

      (Service.find as any).mockReturnValue({
        select: vi.fn().mockResolvedValue([{ _id: '507f1f77bcf86cd799439002' }, { _id: '507f1f77bcf86cd799439001' }]),
      });

      const queryMock: any = {
        populate: vi.fn(),
        sort: vi.fn(),
        limit: vi.fn(),
        lean: vi.fn().mockResolvedValue([]),
      };
      queryMock.populate.mockReturnValue(queryMock);
      queryMock.sort.mockReturnValue(queryMock);
      queryMock.limit.mockReturnValue(queryMock);
      (Alert.find as any).mockReturnValue(queryMock)

      const res = await request(app).get('/api/alerts')

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(Alert.find).toHaveBeenCalledWith(
        expect.objectContaining({
          serviceId: { $in: ['507f1f77bcf86cd799439002', '507f1f77bcf86cd799439001'] },
        }),
      )
    })

    it('debería retornar lista vacía si un Supervisor intenta consultar un servicio no asignado', async () => {
      currentAuthUser = {
        _id: 'staff-supervisor-1',
        firstName: 'Supervisor',
        lastName: 'Urgencias',
        roleId: { level: 10, permissions: ['shifts.view'] },
      };

      // Asignado únicamente a 507f1f77bcf86cd799439002
      (Service.find as any).mockReturnValue({
        select: vi.fn().mockResolvedValue([{ _id: '507f1f77bcf86cd799439002' }]),
      });

      // Intenta consultar 507f1f77bcf86cd799439003 (servicio ajeno)
      const res = await request(app).get('/api/alerts?serviceId=507f1f77bcf86cd799439003')

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.alerts).toEqual([])
      expect(res.body.data.unreadCount).toBe(0)
      // No debería llegar a consultar la base de datos de alertas para ese servicio
      expect(Alert.find).not.toHaveBeenCalled()
    })

    it('debería retornar lista vacía si un Supervisor no tiene ningún servicio asignado a su cargo', async () => {
      currentAuthUser = {
        _id: 'staff-sin-servicio',
        firstName: 'Supervisor',
        lastName: 'Flotante',
        roleId: { level: 10, permissions: ['shifts.view'] },
      };

      (Service.find as any).mockReturnValue({
        select: vi.fn().mockResolvedValue([]),
      });

      const res = await request(app).get('/api/alerts')

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.alerts).toEqual([])
      expect(res.body.data.unreadCount).toBe(0)
      expect(Alert.find).not.toHaveBeenCalled()
    })
  })

  describe('PATCH /api/alerts/:id/acknowledge', () => {
    it('debería cambiar el estado a acknowledged y emitir WebSocket', async () => {
      const alertId = '507f1f77bcf86cd799439010'
      const serviceId = '507f1f77bcf86cd799439001'
      const mockAlert: any = {
        _id: alertId,
        serviceId,
        status: 'active',
      };
      const updatedAlert: any = {
        ...mockAlert,
        status: 'acknowledged',
        acknowledgedBy: 'staff-supervisor-1',
      };

      (Alert.findById as any).mockResolvedValue(mockAlert);
      (Alert.findOneAndUpdate as any).mockResolvedValue(updatedAlert)

      const res = await request(app).patch(`/api/alerts/${alertId}/acknowledge`)

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.status).toBe('acknowledged')
      expect(res.body.data.acknowledgedBy).toBe('staff-supervisor-1')
      expect(socketService.emitAlertAcknowledged).toHaveBeenCalledWith(serviceId, alertId)
    })
  })

  describe('PATCH /api/alerts/:id/resolve', () => {
    it('debería marcar la alerta como resolved con nota y emitir WebSocket', async () => {
      const alertId = '507f1f77bcf86cd799439010'
      const serviceId = '507f1f77bcf86cd799439001'
      const mockAlert: any = {
        _id: alertId,
        serviceId,
        status: 'active',
      };
      const updatedAlert: any = {
        ...mockAlert,
        status: 'resolved',
        resolutionNote: 'Autorizado por contingencia de catástrofe',
      };

      (Alert.findById as any).mockResolvedValue(mockAlert);
      (Alert.findOneAndUpdate as any).mockResolvedValue(updatedAlert)

      const res = await request(app)
        .patch(`/api/alerts/${alertId}/resolve`)
        .send({ resolutionNote: 'Autorizado por contingencia de catástrofe' })

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.status).toBe('resolved')
      expect(res.body.data.resolutionNote).toBe('Autorizado por contingencia de catástrofe')
      expect(socketService.emitAlertResolved).toHaveBeenCalledWith(serviceId, alertId)
    })

    it('debería responder 400 Bad Request si resolutionNote está vacía o tiene menos de 5 caracteres', async () => {
      const res = await request(app)
        .patch('/api/alerts/507f1f77bcf86cd799439010/resolve')
        .send({ resolutionNote: 'abc' })

      expect(res.status).toBe(400)
      expect(res.body.success).toBe(false)
    })
  })

  describe('Security: Anti-NoSQL, validateObjectId & Anti-IDOR (G-06)', () => {
    it('debería responder 400 Bad Request ante query NoSQL injection GET /api/alerts?status[$ne]=resolved', async () => {
      const res = await request(app).get('/api/alerts?status[$ne]=resolved')

      expect(res.status).toBe(400)
      expect(res.body.success).toBe(false)
    })

    it('debería responder 400 Bad Request si PATCH /api/alerts/bad-id/acknowledge recibe un ObjectId inválido', async () => {
      const res = await request(app).patch('/api/alerts/bad-id/acknowledge')

      expect(res.status).toBe(400)
      expect(res.body.success).toBe(false)
    })

    it('debería responder 403 Forbidden si un supervisor del Servicio A intenta acknowledge de alerta del Servicio B (Anti-IDOR)', async () => {
      const validAlertId = '507f1f77bcf86cd799439011'
      const serviceBId = '507f1f77bcf86cd799439022'
      const serviceAId = '507f1f77bcf86cd799439033'

      ;(Service.find as any).mockReturnValue({
        select: vi.fn().mockResolvedValue([{ _id: serviceAId }]),
      })
      ;(Alert.findById as any).mockResolvedValue({
        _id: validAlertId,
        serviceId: serviceBId,
        status: 'active',
      })

      const res = await request(app).patch(`/api/alerts/${validAlertId}/acknowledge`)

      expect(res.status).toBe(403)
      expect(res.body.success).toBe(false)
    })

    it('debería responder 403 Forbidden si un supervisor del Servicio A intenta resolve de alerta del Servicio B (Anti-IDOR)', async () => {
      const validAlertId = '507f1f77bcf86cd799439012'
      const serviceBId = '507f1f77bcf86cd799439022'
      const serviceAId = '507f1f77bcf86cd799439033'

      ;(Service.find as any).mockReturnValue({
        select: vi.fn().mockResolvedValue([{ _id: serviceAId }]),
      })
      ;(Alert.findById as any).mockResolvedValue({
        _id: validAlertId,
        serviceId: serviceBId,
        status: 'active',
      })

      const res = await request(app)
        .patch(`/api/alerts/${validAlertId}/resolve`)
        .send({ resolutionNote: 'Intento cross-servicio no autorizado' })

      expect(res.status).toBe(403)
      expect(res.body.success).toBe(false)
    })
  })
})
