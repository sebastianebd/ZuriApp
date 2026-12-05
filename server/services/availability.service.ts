import mongoose from 'mongoose';
import ReplacementOffer from '../models/replacement-offer.model';
import Replacement from '../models/replacement.model';
import Staff from '../models/staff.model';
import TurnAssignment from '../models/turn-assignment.model';
import { AppError } from '../errors/app-error';
import { CHILE_TIMEZONE, dayjs } from '../utils/date.util';
import {
  CandidateScoreBreakdown,
  ScoredCandidateDTO,
} from '../types/replacement-offer.types';

export const EXCLUDED_REPLACEMENT_STATUSES = [
  'ANULADO',
  'CANCELADO',
  'RECHAZADO',
] as const;

interface ShiftWindow {
  start: Date;
  end: Date;
}

interface SequenceDayRecord {
  dia: number;
  turno_entrada?: string | null;
  turno_salida?: string | null;
  es_libre: boolean;
  sigla: string;
}

interface ReplacementRecord {
  id_entrante?: mongoose.Types.ObjectId | string;
  servicio?: mongoose.Types.ObjectId | string;
  fecha_inicio: Date | string;
  fecha_termino: Date | string;
  status?: string;
}

interface TurnAssignmentRecord {
  staffId?: mongoose.Types.ObjectId | string;
  start_date: Date | string;
  end_date: Date | string;
  snapshot_secuencia?: SequenceDayRecord[];
}

interface PopulatedPositionRef {
  _id?: mongoose.Types.ObjectId | string;
  name?: string;
}

interface StaffCandidateRecord {
  _id?: mongoose.Types.ObjectId | string;
  id?: string;
  rut: string;
  firstName: string;
  lastName: string;
  phone?: string;
  isActive: boolean;
  isDeleted?: boolean;
  positionId?: PopulatedPositionRef | mongoose.Types.ObjectId | string;
  positionName?: string;
}

function toIdString(
  ref: { _id?: mongoose.Types.ObjectId | string } | mongoose.Types.ObjectId | string | undefined
): string {
  if (!ref) return '';
  if (typeof ref === 'string') return ref;
  if (typeof ref === 'object' && '_id' in ref && ref._id) {
    return ref._id.toString();
  }
  return ref.toString();
}

function isActiveReplacementStatus(status?: string): boolean {
  if (!status) return true;
  const upper = status.toUpperCase();
  return !(EXCLUDED_REPLACEMENT_STATUSES as readonly string[]).includes(upper);
}

function expandAssignmentToWindows(
  assignment: TurnAssignmentRecord,
  windowStart: Date,
  windowEnd: Date
): ShiftWindow[] {
  if (!assignment.start_date || !assignment.end_date) {
    return [];
  }

  const assignStartUtc = dayjs.utc(assignment.start_date).startOf('day');
  const assignEndUtc = dayjs.utc(assignment.end_date).startOf('day');
  const winStartUtc = dayjs.utc(windowStart).startOf('day');
  const winEndUtc = dayjs.utc(windowEnd).startOf('day');

  const iterStart = assignStartUtc.isAfter(winStartUtc) ? assignStartUtc : winStartUtc;
  const iterEnd = assignEndUtc.isBefore(winEndUtc) ? assignEndUtc : winEndUtc;

  if (iterStart.isAfter(iterEnd)) {
    return [];
  }

  const windows: ShiftWindow[] = [];
  const totalDays = iterEnd.diff(iterStart, 'day') + 1;
  const seq = assignment.snapshot_secuencia;

  for (let i = 0; i < totalDays; i++) {
    const currentUtc = iterStart.add(i, 'day');
    const dateStr = currentUtc.format('YYYY-MM-DD');

    if (Array.isArray(seq) && seq.length > 0) {
      const diffDays = currentUtc.diff(assignStartUtc, 'day');
      if (diffDays < 0) continue;
      const seqDay = seq[diffDays % seq.length];
      if (!seqDay || seqDay.es_libre || seqDay.sigla === 'X' || seqDay.sigla === '-') {
        continue;
      }

      const entryTime = seqDay.turno_entrada || '08:00';
      const exitTime = seqDay.turno_salida || '20:00';
      const startM = dayjs.tz(`${dateStr} ${entryTime}`, 'YYYY-MM-DD HH:mm', CHILE_TIMEZONE);
      let endM = dayjs.tz(`${dateStr} ${exitTime}`, 'YYYY-MM-DD HH:mm', CHILE_TIMEZONE);
      if (!endM.isAfter(startM)) {
        endM = endM.add(1, 'day');
      }
      windows.push({ start: startM.toDate(), end: endM.toDate() });
    } else {
      const startM = dayjs.tz(`${dateStr} 08:00`, 'YYYY-MM-DD HH:mm', CHILE_TIMEZONE);
      const endM = dayjs.tz(`${dateStr} 20:00`, 'YYYY-MM-DD HH:mm', CHILE_TIMEZONE);
      windows.push({ start: startM.toDate(), end: endM.toDate() });
    }
  }

  return windows;
}

export class AvailabilityService {
  /**
   * Evalúa cumplimiento normativo 100% en memoria sobre reemplazos y asignaciones precargadas.
   */
  private static evaluateComplianceInMemory(
    dateStart: Date,
    dateEnd: Date,
    replacements: ReplacementRecord[],
    assignments: TurnAssignmentRecord[]
  ): { valid: boolean; violations: string[] } {
    const violations: string[] = [];

    const offerStart = dayjs(dateStart);
    const offerEnd = dayjs(dateEnd);
    const windowStart = offerStart.subtract(2, 'day').toDate();
    const windowEnd = offerEnd.add(2, 'day').toDate();

    const existingWindows: ShiftWindow[] = [];

    for (const r of replacements) {
      if (!isActiveReplacementStatus(r.status)) continue;
      const rStart = new Date(r.fecha_inicio);
      const rEnd = new Date(r.fecha_termino);
      if (rStart <= windowEnd && rEnd >= windowStart) {
        existingWindows.push({ start: rStart, end: rEnd });
      }
    }

    for (const a of assignments) {
      const windows = expandAssignmentToWindows(a, windowStart, windowEnd);
      existingWindows.push(...windows);
    }

    for (const ex of existingWindows) {
      const exStart = dayjs(ex.start);
      const exEnd = dayjs(ex.end);

      // 1. Colisión exacta o superposición: exStart < offerEnd && exEnd > offerStart
      const isOverlap = exStart.isBefore(offerEnd) && exEnd.isAfter(offerStart);
      if (isOverlap && !violations.includes('COLLISION')) {
        violations.push('COLLISION');
      }

      // 2. Doble turno continuo (NORM-02): gap <= 30 min y jornada continua >= 20 horas
      const gapBeforeMin = Math.abs(offerStart.diff(exEnd, 'minute'));
      const durationA = offerEnd.diff(exStart, 'minute');
      if (gapBeforeMin <= 30 && durationA >= 20 * 60 && !violations.includes('NORM-02')) {
        violations.push('NORM-02');
      }

      const gapAfterMin = Math.abs(exStart.diff(offerEnd, 'minute'));
      const durationB = exEnd.diff(offerStart, 'minute');
      if (gapAfterMin <= 30 && durationB >= 20 * 60 && !violations.includes('NORM-02')) {
        violations.push('NORM-02');
      }

      // 3. Descanso insuficiente de 12h (NORM-01): gap positivo pero < 720 min
      if (!isOverlap) {
        if (offerStart.isAfter(exEnd) || offerStart.isSame(exEnd)) {
          const restMin = offerStart.diff(exEnd, 'minute');
          if (restMin < 12 * 60 && !violations.includes('NORM-01')) {
            violations.push('NORM-01');
          }
        } else if (exStart.isAfter(offerEnd) || exStart.isSame(offerEnd)) {
          const restMin = exStart.diff(offerEnd, 'minute');
          if (restMin < 12 * 60 && !violations.includes('NORM-01')) {
            violations.push('NORM-01');
          }
        }
      }
    }

    return {
      valid: violations.length === 0,
      violations,
    };
  }

  /**
   * Calcula el puntaje y desglose 100% en memoria para un candidato a partir de sus reemplazos precargados.
   */
  private static calculateScoreInMemory(
    staff: StaffCandidateRecord,
    targetServiceId: string,
    targetPositionId: string,
    offerStart: Date,
    staffReplacements: ReplacementRecord[]
  ): ScoredCandidateDTO {
    const staffId = toIdString(staff._id) || staff.id || '';
    const startM = dayjs(offerStart);
    const activeReplacements = staffReplacements.filter((r) =>
      isActiveReplacementStatus(r.status)
    );

    // 1. Horas históricas en el servicio solicitante
    let historicalHoursInService = 0;
    for (const r of activeReplacements) {
      const srvId = toIdString(r.servicio);
      if (srvId === targetServiceId.toString()) {
        const rStart = dayjs(r.fecha_inicio);
        const rEnd = dayjs(r.fecha_termino);
        const h = rEnd.diff(rStart, 'hour', true);
        historicalHoursInService += Math.max(0, h);
      }
    }

    // 2. Horas de descanso desde el último turno (de todos los servicios)
    let hoursSinceLastShift = 999;
    let lastShiftEnd: dayjs.Dayjs | null = null;

    for (const r of activeReplacements) {
      const rEnd = dayjs(r.fecha_termino);
      if (rEnd.isBefore(startM)) {
        if (!lastShiftEnd || rEnd.isAfter(lastShiftEnd)) {
          lastShiftEnd = rEnd;
        }
      }
    }

    if (lastShiftEnd) {
      hoursSinceLastShift = Number(startM.diff(lastShiftEnd, 'hour', true).toFixed(1));
    }

    // 3. Concordancia exacta de cargo
    const staffPosId = toIdString(staff.positionId);
    const matchesPosition = staffPosId === targetPositionId.toString();

    const pointsPosition = matchesPosition ? 30 : 0;
    const pointsRest = hoursSinceLastShift >= 24 ? 20 : 0;
    const pointsExperience = Math.floor(historicalHoursInService / 12);

    const score = Math.max(0, pointsPosition + pointsRest + pointsExperience);

    const breakdown: CandidateScoreBreakdown = {
      matchesPosition,
      hoursSinceLastShift,
      historicalHoursInService: Math.round(historicalHoursInService),
    };

    const positionObj =
      typeof staff.positionId === 'object' && staff.positionId !== null
        ? (staff.positionId as PopulatedPositionRef)
        : undefined;
    const positionName = positionObj?.name || staff.positionName || 'Funcionario/a';

    return {
      staffId,
      fullName: `${staff.firstName} ${staff.lastName}`.trim(),
      rut: staff.rut,
      phone: staff.phone || '+56900000000',
      positionName,
      score,
      breakdown,
    };
  }

  /**
   * Precarga en lote (2 queries con $in + .lean() + proyección mínima) los reemplazos y
   * asignaciones de turno de un conjunto de funcionarios para eliminar el patrón N+1.
   */
  private static async preloadCandidateData(
    staffIds: string[],
    dateStart: Date,
    dateEnd: Date
  ): Promise<{
    replacementsByStaff: Map<string, ReplacementRecord[]>;
    assignmentsByStaff: Map<string, TurnAssignmentRecord[]>;
  }> {
    const replacementsByStaff = new Map<string, ReplacementRecord[]>();
    const assignmentsByStaff = new Map<string, TurnAssignmentRecord[]>();

    if (staffIds.length === 0) {
      return { replacementsByStaff, assignmentsByStaff };
    }

    const windowStart = dayjs(dateStart).subtract(2, 'day').toDate();
    const windowEnd = dayjs(dateEnd).add(2, 'day').toDate();

    const [allReplacements, allAssignments] = await Promise.all([
      Replacement.find({
        id_entrante: { $in: staffIds },
        status: { $nin: [...EXCLUDED_REPLACEMENT_STATUSES] },
      })
        .select('id_entrante servicio fecha_inicio fecha_termino status')
        .lean<ReplacementRecord[]>(),
      TurnAssignment.find({
        staffId: { $in: staffIds },
        start_date: { $lte: windowEnd },
        end_date: { $gte: windowStart },
      })
        .select('staffId start_date end_date snapshot_secuencia')
        .lean<TurnAssignmentRecord[]>(),
    ]);

    for (const r of allReplacements || []) {
      const key = toIdString(r.id_entrante);
      if (!key) continue;
      const list = replacementsByStaff.get(key) || [];
      list.push(r);
      replacementsByStaff.set(key, list);
    }

    for (const a of allAssignments || []) {
      const key = toIdString(a.staffId);
      if (!key) continue;
      const list = assignmentsByStaff.get(key) || [];
      list.push(a);
      assignmentsByStaff.set(key, list);
    }

    return { replacementsByStaff, assignmentsByStaff };
  }

  /**
   * Pre-valida si un candidato cumple todas las restricciones normativas
   * (colisión de horarios, descanso insuficiente < 12h NORM-01, doble turno continuo NORM-02).
   */
  static async validateCompliance(
    staffId: string,
    dateStart: Date,
    dateEnd: Date,
    _shiftType: string
  ): Promise<{ valid: boolean; violations: string[] }> {
    const windowStart = dayjs(dateStart).subtract(2, 'day').toDate();
    const windowEnd = dayjs(dateEnd).add(2, 'day').toDate();

    const [replacements, assignments] = await Promise.all([
      Replacement.find({
        id_entrante: staffId,
        status: { $nin: [...EXCLUDED_REPLACEMENT_STATUSES] },
        fecha_inicio: { $lte: windowEnd },
        fecha_termino: { $gte: windowStart },
      })
        .select('id_entrante servicio fecha_inicio fecha_termino status')
        .lean<ReplacementRecord[]>(),
      TurnAssignment.find({
        staffId,
        start_date: { $lte: windowEnd },
        end_date: { $gte: windowStart },
      })
        .select('staffId start_date end_date snapshot_secuencia')
        .lean<TurnAssignmentRecord[]>(),
    ]);

    return this.evaluateComplianceInMemory(
      dateStart,
      dateEnd,
      replacements || [],
      assignments || []
    );
  }

  /**
   * Evalúa y rankea a los postulantes registrados de una convocatoria específica sin N+1.
   */
  static async scoreOfferApplicants(offerId: string): Promise<ScoredCandidateDTO[]> {
    const offer = await ReplacementOffer.findById(offerId)
      .populate(['serviceId', 'positionId'])
      .lean();

    if (!offer) {
      throw new AppError(404, 'Convocatoria no encontrada');
    }

    if (!offer.applicants || offer.applicants.length === 0) {
      return [];
    }

    const activeApplicantIds = offer.applicants
      .filter((a) => a.status === 'pending' || a.status === 'selected')
      .map((a) => toIdString(a.staffId))
      .filter(Boolean);

    if (activeApplicantIds.length === 0) {
      return [];
    }

    const staffMembers = await Staff.find({
      _id: { $in: activeApplicantIds },
      isActive: true,
      isDeleted: { $ne: true },
    })
      .populate('positionId')
      .lean<StaffCandidateRecord[]>();

    const serviceIdStr = toIdString(offer.serviceId);
    const positionIdStr = toIdString(offer.positionId);

    const eligibleStaff = (staffMembers || []).filter((staff) => {
      if (!staff.isActive || staff.isDeleted) {
        return false;
      }
      const staffPosId = toIdString(staff.positionId);
      return staffPosId === positionIdStr;
    });

    if (eligibleStaff.length === 0) {
      return [];
    }

    const eligibleIds = eligibleStaff
      .map((s) => toIdString(s._id) || s.id || '')
      .filter(Boolean);

    const { replacementsByStaff, assignmentsByStaff } = await this.preloadCandidateData(
      eligibleIds,
      offer.fecha_inicio,
      offer.fecha_termino
    );

    const scoredList: ScoredCandidateDTO[] = [];

    for (const staff of eligibleStaff) {
      const staffId = toIdString(staff._id) || staff.id || '';
      const staffReplacements = replacementsByStaff.get(staffId) || [];
      const staffAssignments = assignmentsByStaff.get(staffId) || [];

      const compliance = this.evaluateComplianceInMemory(
        offer.fecha_inicio,
        offer.fecha_termino,
        staffReplacements,
        staffAssignments
      );

      const candidate = this.calculateScoreInMemory(
        staff,
        serviceIdStr,
        positionIdStr,
        offer.fecha_inicio,
        staffReplacements
      );

      candidate.isValid = compliance.valid;
      candidate.violations = compliance.violations;

      scoredList.push(candidate);
    }

    return scoredList.sort((a, b) => {
      if (a.isValid !== b.isValid) {
        return a.isValid ? -1 : 1;
      }
      return b.score - a.score;
    });
  }

  /**
   * Búsqueda activa: Identifica y rankea al Top 10 de candidatos elegibles de todo el hospital
   * para un servicio, rango de fechas y cargo específico, cargando datos en lote sin N+1.
   */
  static async getTopEligibleCandidates(
    serviceId: string,
    positionId: string,
    dateStart: Date,
    dateEnd: Date
  ): Promise<ScoredCandidateDTO[]> {
    const eligibleStaffMembers = await Staff.find({
      positionId,
      contractType: 'HONORARIO',
      isActive: true,
      isDeleted: { $ne: true },
    })
      .populate('positionId')
      .lean<StaffCandidateRecord[]>();

    if (!eligibleStaffMembers || eligibleStaffMembers.length === 0) {
      return [];
    }

    const staffIds = eligibleStaffMembers
      .map((s) => toIdString(s._id) || s.id || '')
      .filter(Boolean);

    const { replacementsByStaff, assignmentsByStaff } = await this.preloadCandidateData(
      staffIds,
      dateStart,
      dateEnd
    );

    const scoredCandidates: ScoredCandidateDTO[] = [];

    for (const staff of eligibleStaffMembers) {
      const staffId = toIdString(staff._id) || staff.id || '';
      const staffReplacements = replacementsByStaff.get(staffId) || [];
      const staffAssignments = assignmentsByStaff.get(staffId) || [];

      const compliance = this.evaluateComplianceInMemory(
        dateStart,
        dateEnd,
        staffReplacements,
        staffAssignments
      );

      if (compliance.valid) {
        const candidate = this.calculateScoreInMemory(
          staff,
          serviceId,
          positionId,
          dateStart,
          staffReplacements
        );
        scoredCandidates.push(candidate);
      }
    }

    return scoredCandidates.sort((a, b) => b.score - a.score).slice(0, 10);
  }
}

export default AvailabilityService;
