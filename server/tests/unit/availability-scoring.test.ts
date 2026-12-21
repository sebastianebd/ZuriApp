import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AvailabilityService } from '../../services/availability.service';
import ReplacementOffer from '../../models/replacement-offer.model';
import Replacement from '../../models/replacement.model';
import Staff from '../../models/staff.model';
import TurnAssignment from '../../models/turn-assignment.model';

vi.mock('../../models/replacement-offer.model', () => ({
  default: {
    findById: vi.fn(),
  },
}));

vi.mock('../../models/replacement.model', () => ({
  default: {
    find: vi.fn(),
    countDocuments: vi.fn(),
  },
}));

vi.mock('../../models/staff.model', () => ({
  default: {
    find: vi.fn(),
    findById: vi.fn(),
  },
}));

vi.mock('../../models/turn-assignment.model', () => ({
  default: {
    find: vi.fn(),
  },
}));

const chainable = <T,>(value: T) => {
  const p: any = Promise.resolve(value);
  p.select = vi.fn().mockReturnValue(p);
  p.lean = vi.fn().mockResolvedValue(value);
  p.populate = vi.fn().mockReturnValue(p);
  return p;
};

describe('AvailabilityService - Motor de Scoring y Búsqueda Activa', () => {
  const mockServiceId = '507f1f77bcf86cd799439001';
  const mockPositionId = '507f1f77bcf86cd799439002';
  const mockOfferId = '507f1f77bcf86cd799439003';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('scoreOfferApplicants - Rankeo de postulantes registrados', () => {
    it('debe ordenar a los postulantes por mayor puntuación y calcular el breakdown detallado', async () => {
      const mockOffer = {
        _id: mockOfferId,
        serviceId: mockServiceId,
        positionId: mockPositionId,
        tipo_turno: '4TO_TURNO',
        fecha_inicio: new Date('2026-10-10T08:00:00.000Z'),
        fecha_termino: new Date('2026-10-10T20:00:00.000Z'),
        status: 'open',
        applicants: [
          { staffId: 'staff_1', appliedAt: new Date(), status: 'pending' },
          { staffId: 'staff_2', appliedAt: new Date(), status: 'pending' },
        ],
      };

      const mockStaff1 = {
        _id: 'staff_1',
        rut: '11.111.111-1',
        firstName: 'Carlos',
        lastName: 'Pérez',
        phone: '+56911111111',
        positionId: { _id: mockPositionId, name: 'Enfermero/a Clínico/a' },
        isActive: true,
        isDeleted: false,
        contractType: 'HONORARIO',
      };

      const mockStaff2 = {
        _id: 'staff_2',
        rut: '22.222.222-2',
        firstName: 'Juan',
        lastName: 'Soto',
        phone: '+56922222222',
        positionId: { _id: mockPositionId, name: 'Enfermero/a Clínico/a' },
        isActive: true,
        isDeleted: false,
        contractType: 'HONORARIO',
      };

      (ReplacementOffer.findById as any).mockReturnValue(chainable(mockOffer));
      (Staff.find as any).mockReturnValue(chainable([mockStaff1, mockStaff2]));

      // Reemplazos previos en lote: staff_1 tiene 3 turnos de 24h en mockServiceId, staff_2 tiene 0
      (Replacement.find as any).mockReturnValue(
        chainable([
          { id_entrante: 'staff_1', servicio: mockServiceId, fecha_inicio: new Date('2026-09-01'), fecha_termino: new Date('2026-09-02'), status: 'FINALIZADO' },
          { id_entrante: 'staff_1', servicio: mockServiceId, fecha_inicio: new Date('2026-09-10'), fecha_termino: new Date('2026-09-11'), status: 'FINALIZADO' },
          { id_entrante: 'staff_1', servicio: mockServiceId, fecha_inicio: new Date('2026-09-20'), fecha_termino: new Date('2026-09-21'), status: 'FINALIZADO' },
        ])
      );

      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const results = await AvailabilityService.scoreOfferApplicants(mockOfferId);

      expect(results).toHaveLength(2);
      expect(results[0].staffId).toBe('staff_1');
      expect(results[0].fullName).toBe('Carlos Pérez');
      expect(results[0].score).toBeGreaterThan(results[1].score);
      expect(results[0].breakdown.historicalHoursInService).toBe(72); // 3 turnos de 24 horas
      expect(results[1].breakdown.historicalHoursInService).toBe(0);
    });

    it('descarta candidatos con incompatibilidad de cargo o inactivos', async () => {
      const mockOffer = {
        _id: mockOfferId,
        serviceId: mockServiceId,
        positionId: mockPositionId,
        tipo_turno: '4TO_TURNO',
        fecha_inicio: new Date('2026-10-10T08:00:00.000Z'),
        fecha_termino: new Date('2026-10-10T20:00:00.000Z'),
        status: 'open',
        applicants: [
          { staffId: 'staff_inactive', appliedAt: new Date(), status: 'pending' },
        ],
      };

      const mockInactiveStaff = {
        _id: 'staff_inactive',
        rut: '33.333.333-3',
        firstName: 'Pedro',
        lastName: 'Inactivo',
        phone: '+56933333333',
        positionId: { _id: mockPositionId, name: 'Enfermero/a Clínico/a' },
        isActive: false,
        isDeleted: false,
        contractType: 'HONORARIO',
      };

      (ReplacementOffer.findById as any).mockReturnValue(chainable(mockOffer));
      (Staff.find as any).mockReturnValue(chainable([mockInactiveStaff]));

      const results = await AvailabilityService.scoreOfferApplicants(mockOfferId);
      expect(results).toHaveLength(0);
    });

    it('debe priorizar al candidato con más horas históricas trabajadas en el servicio', async () => {
      const mockOffer = {
        _id: mockOfferId,
        serviceId: mockServiceId,
        positionId: mockPositionId,
        tipo_turno: '4TO_TURNO',
        fecha_inicio: new Date('2026-10-20T08:00:00.000Z'),
        fecha_termino: new Date('2026-10-20T20:00:00.000Z'),
        status: 'open',
        applicants: [
          { staffId: 'staff_newbie', appliedAt: new Date(), status: 'pending' },
          { staffId: 'staff_veteran', appliedAt: new Date(), status: 'pending' },
        ],
      };

      const mockNewbie = {
        _id: 'staff_newbie',
        rut: '55.555.555-5',
        firstName: 'Novato',
        lastName: 'Pérez',
        positionId: { _id: mockPositionId, name: 'Enfermero/a' },
        isActive: true,
        isDeleted: false,
        contractType: 'HONORARIO',
      };

      const mockVeteran = {
        _id: 'staff_veteran',
        rut: '66.666.666-6',
        firstName: 'Veterano',
        lastName: 'Soto',
        positionId: { _id: mockPositionId, name: 'Enfermero/a' },
        isActive: true,
        isDeleted: false,
        contractType: 'HONORARIO',
      };

      (ReplacementOffer.findById as any).mockReturnValue(chainable(mockOffer));
      (Staff.find as any).mockReturnValue(chainable([mockNewbie, mockVeteran]));

      const batchReplacements = [
        {
          id_entrante: 'staff_newbie',
          servicio: mockServiceId,
          fecha_inicio: new Date('2026-09-01T08:00Z'),
          fecha_termino: new Date('2026-09-01T20:00Z'),
          status: 'FINALIZADO',
        },
        ...Array.from({ length: 10 }, (_, i) => {
          const day = (i + 1).toString().padStart(2, '0');
          return {
            id_entrante: 'staff_veteran',
            servicio: mockServiceId,
            fecha_inicio: new Date(`2026-09-${day}T08:00:00Z`),
            fecha_termino: new Date(`2026-09-${day}T20:00:00Z`),
            status: 'FINALIZADO',
          };
        }),
      ];

      (Replacement.find as any).mockReturnValue(chainable(batchReplacements));
      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const results = await AvailabilityService.scoreOfferApplicants(mockOfferId);

      expect(results).toHaveLength(2);
      expect(results[0].staffId).toBe('staff_veteran');
      expect(results[1].staffId).toBe('staff_newbie');

      expect(results[0].breakdown).toMatchObject({
        matchesPosition: true,
        hoursSinceLastShift: expect.any(Number),
        historicalHoursInService: 120,
      });

      expect(results[1].breakdown).toMatchObject({
        matchesPosition: true,
        historicalHoursInService: 12,
      });

      // Veterano (30 + 20 + 10) = 60; Novato (30 + 20 + 1) = 51
      expect(results[0].score).toBe(60);
      expect(results[1].score).toBe(51);
    });
  });

  describe('getTopEligibleCandidates - Búsqueda Activa (Top 10 de contingencia)', () => {
    it('retorna hasta 10 candidatos ordenados por puntaje incluyendo teléfono directo', async () => {
      const mockStaffList = Array.from({ length: 15 }, (_, i) => ({
        _id: `staff_h_${i + 1}`,
        rut: `1${i}.000.000-0`,
        firstName: 'Funcionario',
        lastName: `Numero ${i + 1}`,
        phone: `+569000000${i + 1}`,
        positionId: { _id: mockPositionId, name: 'Técnico en Enfermería' },
        isActive: true,
        isDeleted: false,
        contractType: 'HONORARIO',
      }));

      (Staff.find as any).mockReturnValue(chainable(mockStaffList));
      (Replacement.find as any).mockReturnValue(chainable([]));
      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const dateStart = new Date('2026-10-15T08:00:00.000Z');
      const dateEnd = new Date('2026-10-15T20:00:00.000Z');

      const results = await AvailabilityService.getTopEligibleCandidates(
        mockServiceId,
        mockPositionId,
        dateStart,
        dateEnd
      );

      expect(results.length).toBeLessThanOrEqual(10);
      expect(results[0]).toHaveProperty('phone');
      expect(results[0].phone).toBeTruthy();
      expect(results[0]).toHaveProperty('score');
      expect(results[0]).toHaveProperty('breakdown');
    });

    it('descarta candidatos que violen descanso NORM-01 (<12h) con turno previo', async () => {
      const mockStaffCandidate = {
        _id: 'staff_conflict',
        rut: '44.444.444-4',
        firstName: 'Ana',
        lastName: 'Conflicto',
        phone: '+56944444444',
        positionId: { _id: mockPositionId, name: 'Técnico en Enfermería' },
        isActive: true,
        isDeleted: false,
        contractType: 'HONORARIO',
      };

      (Staff.find as any).mockReturnValue(chainable([mockStaffCandidate]));

      // Turno previo que finaliza a las 00:00 del mismo día del inicio de la oferta (08:00) -> descanso de 8 horas (<12h)
      (Replacement.find as any).mockReturnValue(
        chainable([
          {
            id_entrante: 'staff_conflict',
            fecha_inicio: new Date('2026-10-14T12:00:00.000Z'),
            fecha_termino: new Date('2026-10-15T00:00:00.000Z'),
            status: 'EN CURSO',
          },
        ])
      );
      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const dateStart = new Date('2026-10-15T08:00:00.000Z');
      const dateEnd = new Date('2026-10-15T20:00:00.000Z');

      const results = await AvailabilityService.getTopEligibleCandidates(
        mockServiceId,
        mockPositionId,
        dateStart,
        dateEnd
      );

      expect(results).toHaveLength(0);
    });
  });

  describe('validateCompliance - Pre-validación normativa en memoria', () => {
    it('detecta colisión exacta de horarios', async () => {
      (Replacement.find as any).mockReturnValue(
        chainable([
          {
            id_entrante: 'staff_colision',
            fecha_inicio: new Date('2026-10-15T08:00:00.000Z'),
            fecha_termino: new Date('2026-10-15T20:00:00.000Z'),
            status: 'EN CURSO',
          },
        ])
      );
      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const validation = await AvailabilityService.validateCompliance(
        'staff_colision',
        new Date('2026-10-15T12:00:00.000Z'),
        new Date('2026-10-15T18:00:00.000Z'),
        '4TO_TURNO'
      );

      expect(validation.valid).toBe(false);
      expect(validation.violations).toContain('COLLISION');
    });

    it('detecta doble turno continuo de 24 horas (NORM-02)', async () => {
      (Replacement.find as any).mockReturnValue(
        chainable([
          {
            id_entrante: 'staff_double_shift',
            fecha_inicio: new Date('2026-10-14T20:00:00.000Z'),
            fecha_termino: new Date('2026-10-15T08:00:00.000Z'),
            status: 'EN CURSO',
          },
        ])
      );
      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const validation = await AvailabilityService.validateCompliance(
        'staff_double_shift',
        new Date('2026-10-15T08:00:00.000Z'),
        new Date('2026-10-15T20:00:00.000Z'),
        '4TO_TURNO'
      );

      expect(validation.valid).toBe(false);
      expect(validation.violations).toContain('NORM-02');
    });
  });

  describe('Blindaje G-04: ANULADO mayúscula, TurnAssignment por rango y Batch sin N+1 (F-13, F-21, F-22)', () => {
    it('ignora Replacement con status ANULADO (mayúscula) en validateCompliance y excluye ANULADO/CANCELADO/RECHAZADO en la query (F-13)', async () => {
      (Replacement.find as any).mockImplementation((query: any) => {
        const excluded: string[] = query?.status?.$nin || [];
        const allDocs = [
          {
            id_entrante: 'staff_anulado',
            servicio: mockServiceId,
            fecha_inicio: new Date('2026-10-15T08:00:00.000Z'),
            fecha_termino: new Date('2026-10-15T20:00:00.000Z'),
            status: 'ANULADO',
          },
        ];
        const filtered = allDocs.filter(
          (doc) => !excluded.includes(doc.status) && query?.status?.$ne !== doc.status
        );
        return chainable(filtered);
      });
      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const validation = await AvailabilityService.validateCompliance(
        'staff_anulado',
        new Date('2026-10-15T10:00:00.000Z'),
        new Date('2026-10-15T18:00:00.000Z'),
        'LARGO'
      );

      expect(validation.valid).toBe(true);
      expect(validation.violations).toEqual([]);
      expect(Replacement.find).toHaveBeenCalledWith(
        expect.objectContaining({
          status: { $nin: expect.arrayContaining(['ANULADO', 'CANCELADO', 'RECHAZADO']) },
        })
      );
    });

    it('NO suma horas históricas de Replacement con status ANULADO en scoreOfferApplicants (F-13)', async () => {
      const mockOffer = {
        _id: mockOfferId,
        serviceId: mockServiceId,
        positionId: mockPositionId,
        tipo_turno: 'LARGO',
        fecha_inicio: new Date('2026-10-20T11:00:00.000Z'),
        fecha_termino: new Date('2026-10-20T23:00:00.000Z'),
        status: 'open',
        applicants: [{ staffId: 'staff_hist', appliedAt: new Date(), status: 'pending' }],
      };

      const mockStaff = {
        _id: 'staff_hist',
        rut: '19.111.111-1',
        firstName: 'Sofía',
        lastName: 'Rojas',
        phone: '+56988887777',
        positionId: { _id: mockPositionId, name: 'Enfermero/a' },
        isActive: true,
        isDeleted: false,
        contractType: 'HONORARIO',
      };

      (ReplacementOffer.findById as any).mockReturnValue(chainable(mockOffer));
      (Staff.find as any).mockReturnValue(chainable([mockStaff]));
      (Replacement.find as any).mockImplementation((query: any) => {
        const excluded: string[] = query?.status?.$nin || [];
        const docs = [
          {
            id_entrante: 'staff_hist',
            servicio: mockServiceId,
            fecha_inicio: new Date('2026-10-01T11:00:00.000Z'),
            fecha_termino: new Date('2026-10-01T23:00:00.000Z'),
            status: 'ANULADO',
          },
        ].filter((d) => !excluded.includes(d.status) && query?.status?.$ne !== d.status);
        return chainable(docs);
      });
      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const results = await AvailabilityService.scoreOfferApplicants(mockOfferId);

      expect(results).toHaveLength(1);
      expect(results[0].breakdown.historicalHoursInService).toBe(0);
    });

    it('consulta TurnAssignment por start_date/end_date y detecta COLLISION usando snapshot_secuencia en America/Santiago (F-21)', async () => {
      (Replacement.find as any).mockReturnValue(chainable([]));
      (TurnAssignment.find as any).mockImplementation((query: any) => {
        if (query?.start_date && query?.end_date) {
          return chainable([
            {
              staffId: 'staff_turn_overlap',
              start_date: new Date('2026-10-14T00:00:00.000Z'),
              end_date: new Date('2026-10-16T00:00:00.000Z'),
              snapshot_secuencia: [
                { dia: 1, sigla: 'L', turno_entrada: '08:00', turno_salida: '20:00', es_libre: false },
                { dia: 2, sigla: 'L', turno_entrada: '08:00', turno_salida: '20:00', es_libre: false },
                { dia: 3, sigla: 'X', turno_entrada: null, turno_salida: null, es_libre: true },
              ],
            },
          ]);
        }
        return chainable([]);
      });

      const validation = await AvailabilityService.validateCompliance(
        'staff_turn_overlap',
        new Date('2026-10-15T12:00:00.000Z'),
        new Date('2026-10-15T20:00:00.000Z'),
        'LARGO'
      );

      expect(TurnAssignment.find).toHaveBeenCalledWith(
        expect.objectContaining({
          start_date: expect.any(Object),
          end_date: expect.any(Object),
        })
      );
      expect((TurnAssignment.find as any).mock.calls[0][0]).not.toHaveProperty('date');
      expect(validation.valid).toBe(false);
      expect(validation.violations).toContain('COLLISION');
    });

    it('evita N+1 en getTopEligibleCandidates con 10 candidatos (<= 2 queries totales a Replacement y TurnAssignment) (F-22)', async () => {
      const mockStaffList = Array.from({ length: 10 }, (_, i) => ({
        _id: `staff_batch_${i + 1}`,
        rut: `1${i}.111.111-1`,
        firstName: 'Candidato',
        lastName: `Batch ${i + 1}`,
        phone: `+5691000000${i}`,
        positionId: { _id: mockPositionId, name: 'Técnico en Enfermería' },
        isActive: true,
        isDeleted: false,
        contractType: 'HONORARIO',
      }));

      (Staff.find as any).mockReturnValue(chainable(mockStaffList));
      (Replacement.find as any).mockReturnValue(chainable([]));
      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const results = await AvailabilityService.getTopEligibleCandidates(
        mockServiceId,
        mockPositionId,
        new Date('2026-10-20T11:00:00.000Z'),
        new Date('2026-10-20T23:00:00.000Z')
      );

      expect(results).toHaveLength(10);
      const totalDbCalls =
        (Replacement.find as any).mock.calls.length +
        (TurnAssignment.find as any).mock.calls.length;
      expect(totalDbCalls).toBeLessThanOrEqual(2);
    });

    it('evita N+1 en scoreOfferApplicants con 10 postulantes (<= 2 queries totales a Replacement y TurnAssignment) (F-22)', async () => {
      const mockStaffList = Array.from({ length: 10 }, (_, i) => ({
        _id: `staff_app_${i + 1}`,
        rut: `2${i}.111.111-1`,
        firstName: 'Postulante',
        lastName: `Batch ${i + 1}`,
        phone: `+5692000000${i}`,
        positionId: { _id: mockPositionId, name: 'Técnico en Enfermería' },
        isActive: true,
        isDeleted: false,
        contractType: 'HONORARIO',
      }));

      const mockOffer = {
        _id: mockOfferId,
        serviceId: mockServiceId,
        positionId: mockPositionId,
        tipo_turno: 'LARGO',
        fecha_inicio: new Date('2026-10-20T11:00:00.000Z'),
        fecha_termino: new Date('2026-10-20T23:00:00.000Z'),
        status: 'open',
        applicants: mockStaffList.map((s) => ({
          staffId: s._id,
          appliedAt: new Date(),
          status: 'pending',
        })),
      };

      (ReplacementOffer.findById as any).mockReturnValue(chainable(mockOffer));
      (Staff.find as any).mockReturnValue(chainable(mockStaffList));
      (Replacement.find as any).mockReturnValue(chainable([]));
      (TurnAssignment.find as any).mockReturnValue(chainable([]));

      const results = await AvailabilityService.scoreOfferApplicants(mockOfferId);

      expect(results).toHaveLength(10);
      const totalDbCalls =
        (Replacement.find as any).mock.calls.length +
        (TurnAssignment.find as any).mock.calls.length;
      expect(totalDbCalls).toBeLessThanOrEqual(2);
    });
  });
});
