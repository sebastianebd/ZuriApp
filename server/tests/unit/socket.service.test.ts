import { describe, it, expect, vi, beforeEach } from 'vitest';
import socketService from '../../services/socket.service';
import socketConfig from '../../config/socket';

describe('SocketService - Scoped Room Emission & Facade Tests', () => {
  let mockIo: any;
  let mockTo: any;
  let socketsMap: Map<string, { disconnect: ReturnType<typeof vi.fn> }>;

  beforeEach(() => {
    vi.clearAllMocks();

    mockTo = {
      to: vi.fn().mockReturnThis(),
      emit: vi.fn(),
    };

    socketsMap = new Map();

    mockIo = {
      to: vi.fn().mockReturnValue(mockTo),
      emit: vi.fn(),
      sockets: {
        sockets: socketsMap,
      },
    };

    vi.spyOn(socketConfig, 'getIO').mockReturnValue(mockIo as any);
  });

  it('emitTurnUpdate emite a staff:{id} y desktop:all sin broadcast global', () => {
    socketService.emitTurnUpdate('staff-1');

    expect(mockIo.to).toHaveBeenCalledWith('staff:staff-1');
    expect(mockTo.to).toHaveBeenCalledWith('desktop:all');
    expect(mockTo.emit).toHaveBeenCalledWith('turn:update', { staffId: 'staff-1' });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitHistoryUpdate emite a desktop:all sin broadcast global', () => {
    socketService.emitHistoryUpdate('annul', 'rep-123');

    expect(mockIo.to).toHaveBeenCalledWith('desktop:all');
    expect(mockTo.emit).toHaveBeenCalledWith('history:update', { action: 'annul', id: 'rep-123' });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitDashboardInvalidated emite a service:{id} y hospital:all sin broadcast global', () => {
    socketService.emitDashboardInvalidated('srv-urgencias');

    expect(mockIo.to).toHaveBeenCalledWith('service:srv-urgencias');
    expect(mockTo.to).toHaveBeenCalledWith('hospital:all');
    expect(mockTo.emit).toHaveBeenCalledWith('dashboard:invalidated', { serviceId: 'srv-urgencias' });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitAlertNew debería emitir exclusivamente a la sala del servicio y a hospital:all', () => {
    const alert = { _id: 'alert-1', ruleId: 'NORM-01', message: 'Test alert' };
    socketService.emitAlertNew('srv-urgencias', alert);

    expect(mockIo.to).toHaveBeenCalledWith('service:srv-urgencias');
    expect(mockTo.to).toHaveBeenCalledWith('hospital:all');
    expect(mockTo.emit).toHaveBeenCalledWith('alert:new', alert);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitAlertAcknowledged debería emitir a la sala del servicio y a hospital:all', () => {
    socketService.emitAlertAcknowledged('srv-urgencias', 'alert-1');

    expect(mockIo.to).toHaveBeenCalledWith('service:srv-urgencias');
    expect(mockTo.to).toHaveBeenCalledWith('hospital:all');
    expect(mockTo.emit).toHaveBeenCalledWith('alert:acknowledged', { alertId: 'alert-1' });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitAlertResolved debería emitir a la sala del servicio y a hospital:all', () => {
    socketService.emitAlertResolved('srv-urgencias', 'alert-1');

    expect(mockIo.to).toHaveBeenCalledWith('service:srv-urgencias');
    expect(mockTo.to).toHaveBeenCalledWith('hospital:all');
    expect(mockTo.emit).toHaveBeenCalledWith('alert:resolved', { alertId: 'alert-1' });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitOfferCreated emite a service:{id}, hospital:all y honorario:offers sin broadcast global', () => {
    const payload = { offerId: 'offer-1', tipo_turno: 'Largo' };
    socketService.emitOfferCreated('srv-uci', payload);

    expect(mockIo.to).toHaveBeenCalledWith('service:srv-uci');
    expect(mockTo.to).toHaveBeenCalledWith('hospital:all');
    expect(mockTo.to).toHaveBeenCalledWith('honorario:offers');
    expect(mockTo.emit).toHaveBeenCalledWith('offer:created', payload);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitOfferApplied emite a service:{id} y hospital:all sin broadcast global', () => {
    const payload = { offerId: 'offer-1', applicantsCount: 2 };
    socketService.emitOfferApplied('srv-uci', payload);

    expect(mockIo.to).toHaveBeenCalledWith('service:srv-uci');
    expect(mockTo.to).toHaveBeenCalledWith('hospital:all');
    expect(mockTo.emit).toHaveBeenCalledWith('offer:applied', payload);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitOfferWithdrawnConflict emite a service:{id} y hospital:all sin broadcast global', () => {
    const payload = { offerId: 'offer-1', staffId: 'staff-1' };
    socketService.emitOfferWithdrawnConflict('srv-uci', payload);

    expect(mockIo.to).toHaveBeenCalledWith('service:srv-uci');
    expect(mockTo.to).toHaveBeenCalledWith('hospital:all');
    expect(mockTo.emit).toHaveBeenCalledWith('offer:applicant_withdrawn', payload);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitOfferCancelled emite a service:{id}, hospital:all y honorario:offers sin broadcast global', () => {
    const payload = { offerId: 'offer-1', status: 'cancelled' };
    socketService.emitOfferCancelled('srv-uci', payload);

    expect(mockIo.to).toHaveBeenCalledWith('service:srv-uci');
    expect(mockTo.to).toHaveBeenCalledWith('hospital:all');
    expect(mockTo.to).toHaveBeenCalledWith('honorario:offers');
    expect(mockTo.emit).toHaveBeenCalledWith('offer:cancelled', payload);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitOfferAwarded emite únicamente a staff:{id} sin broadcast global', () => {
    const payload = { offerId: 'offer-1', staffId: 'staff-winner' };
    socketService.emitOfferAwarded('staff-winner', payload);

    expect(mockIo.to).toHaveBeenCalledWith('staff:staff-winner');
    expect(mockTo.to).not.toHaveBeenCalled();
    expect(mockTo.emit).toHaveBeenCalledWith('offer:awarded', payload);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitStaffUpdate emite a desktop:all sin broadcast global', () => {
    socketService.emitStaffUpdate('update', 'staff-1');

    expect(mockIo.to).toHaveBeenCalledWith('desktop:all');
    expect(mockTo.emit).toHaveBeenCalledWith('staff:update', { action: 'update', staffId: 'staff-1' });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitAuditUpdate emite a desktop:all sin broadcast global', () => {
    const payload = {
      action: 'CREATE',
      module: 'STAFF',
      account: 'Admin Test',
      description: 'Creó funcionario',
    };
    socketService.emitAuditUpdate(payload);

    expect(mockIo.to).toHaveBeenCalledWith('desktop:all');
    expect(mockTo.emit).toHaveBeenCalledWith('audit:update', payload);
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitAccountSuspended emite a staff:{id} y desktop:all sin broadcast global', () => {
    socketService.emitAccountSuspended('staff-1');

    expect(mockIo.to).toHaveBeenCalledWith('staff:staff-1');
    expect(mockTo.to).toHaveBeenCalledWith('desktop:all');
    expect(mockTo.emit).toHaveBeenCalledWith('account:suspended', { staffId: 'staff-1' });
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('emitReplacementsUpdated emite a desktop:all con payload opcional sin broadcast global', () => {
    socketService.emitReplacementsUpdated({ count: 3 });
    expect(mockIo.to).toHaveBeenCalledWith('desktop:all');
    expect(mockTo.emit).toHaveBeenCalledWith('replacementsUpdated', { count: 3 });

    socketService.emitReplacementsUpdated();
    expect(mockTo.emit).toHaveBeenCalledWith('replacementsUpdated', {});
    expect(mockIo.emit).not.toHaveBeenCalled();
  });

  it('isSocketConnected retorna true si está conectado, false si no existe y false fail-safe si getIO lanza', () => {
    socketsMap.set('sock-active', { disconnect: vi.fn() });

    expect(socketService.isSocketConnected('sock-active')).toBe(true);
    expect(socketService.isSocketConnected('sock-missing')).toBe(false);

    vi.spyOn(socketConfig, 'getIO').mockImplementationOnce(() => {
      throw new Error('Socket.io no inicializado');
    });
    expect(socketService.isSocketConnected('sock-active')).toBe(false);
  });

  it('disconnectAccountSocket desconecta el socket si existe y es fail-safe si no existe o getIO lanza', () => {
    const disconnectSpy = vi.fn();
    socketsMap.set('sock-active', { disconnect: disconnectSpy });

    socketService.disconnectAccountSocket('sock-active');
    expect(disconnectSpy).toHaveBeenCalledWith(true);

    expect(() => socketService.disconnectAccountSocket('sock-missing')).not.toThrow();

    vi.spyOn(socketConfig, 'getIO').mockImplementationOnce(() => {
      throw new Error('Socket.io no inicializado');
    });
    expect(() => socketService.disconnectAccountSocket('sock-active')).not.toThrow();
  });
});
