import mongoose from 'mongoose';
import * as Sentry from '@sentry/node';
import ReplacementOffer from '../models/replacement-offer.model';
import Replacement from '../models/replacement.model';
import Staff from '../models/staff.model';
import Service from '../models/service.model';
import Alert from '../models/alert.model';
import socketService from './socket.service';
import notificationService from './notification.service';
import AvailabilityService, {
  EXCLUDED_REPLACEMENT_STATUSES,
} from './availability.service';
import { replacementOfferQueue } from '../queues/replacement-offer.queue';
import {
  CreateReplacementOfferDTO,
  ScoredCandidateDTO,
} from '../types/replacement-offer.types';
import { AppError } from '../errors/app-error';
import { escapeRegex } from '../utils/regex';
import { getChileMonthYear, nowInChile } from '../utils/date.util';
import logger from '../config/logger.config';
import { delPattern } from '../config/redis.config';

interface PopulatedEntityRef {
  _id?: mongoose.Types.ObjectId | string;
  nombre?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
}

interface ApplicantLike {
  staffId?: mongoose.Types.ObjectId | string;
  status?: string;
  appliedAt?: Date;
}

function refToId(
  ref: PopulatedEntityRef | mongoose.Types.ObjectId | string | undefined
): string {
  if (!ref) return '';
  if (typeof ref === 'string') return ref;
  if (typeof ref === 'object' && '_id' in ref && ref._id) {
    return ref._id.toString();
  }
  return ref.toString();
}

export function countActiveApplicants(applicants?: ApplicantLike[]): number {
  if (!applicants || !Array.isArray(applicants)) return 0;
  return applicants.filter(
    (a) => a.status === 'pending' || a.status === 'selected'
  ).length;
}

function getActiveApplicantIds(applicants?: ApplicantLike[]): string[] {
  if (!Array.isArray(applicants)) return [];
  return applicants
    .filter((a) => a.status === 'pending' && a.staffId)
    .map((a) => refToId(a.staffId))
    .filter(Boolean);
}

function formatCalendarDateUtc(date: Date | string): string {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return String(date);
  return parsed.toLocaleDateString('es-CL', { timeZone: 'UTC' });
}

async function resolveServiceNameSafe(serviceId: string): Promise<string> {
  try {
    const srv = await Service.findById(serviceId).select('nombre').lean();
    return srv?.nombre || 'Servicio Hospitalario';
  } catch {
    return 'Servicio Hospitalario';
  }
}

async function notifyNewOfferToEligibleHonorarios(params: {
  offerId: string;
  serviceId: string;
  positionId: string;
  tipoTurno: string;
  fechaInicio: Date | string;
  fechaTermino: Date | string;
}): Promise<void> {
  const [serviceName, candidates] = await Promise.all([
    resolveServiceNameSafe(params.serviceId),
    Staff.find({
      contractType: 'HONORARIO',
      positionId: params.positionId,
      isActive: true,
      isDeleted: false,
    })
      .select('_id')
      .lean(),
  ]);

  if (candidates.length === 0) return;

  const startStr = formatCalendarDateUtc(params.fechaInicio);
  const endStr = formatCalendarDateUtc(params.fechaTermino);
  const payload = {
    title: 'Nueva oferta de reemplazo',
    body: `Disponible turno ${params.tipoTurno} en ${serviceName} (${startStr} al ${endStr}).`,
    tag: `offer-new-${params.offerId}`,
    data: {
      url: '/portal/offers',
      type: 'new_offer' as const,
    },
  };

  const CHUNK_SIZE = 20;
  for (let i = 0; i < candidates.length; i += CHUNK_SIZE) {
    const chunk = candidates.slice(i, i + CHUNK_SIZE);
    await Promise.allSettled(
      chunk.map((candidate) =>
        notificationService.sendWebPush(candidate._id.toString(), payload, {
          serviceId: params.serviceId,
        })
      )
    );
  }
}

async function notifyOfferFinalizedToApplicants(params: {
  offerId: string;
  serviceId: string;
  serviceName?: string;
  tipoTurno: string;
  applicantIds: string[];
  reasonText: string;
}): Promise<void> {
  const uniqueIds = Array.from(new Set(params.applicantIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const serviceName =
    params.serviceName || (await resolveServiceNameSafe(params.serviceId));
  const nowIso = new Date().toISOString();
  const body = `La convocatoria de turno ${params.tipoTurno} en ${serviceName} ${params.reasonText}.`;

  await Promise.allSettled(
    uniqueIds.map(async (applicantId) => {
      socketService.emitPortalNotification(applicantId, {
        id: `offer-finalized-${params.offerId}-${applicantId}`,
        type: 'offer_finalized',
        title: 'Convocatoria finalizada',
        message: body,
        date: nowIso,
      });

      await notificationService.sendWebPush(
        applicantId,
        {
          title: 'Convocatoria finalizada',
          body,
          tag: `offer-finalized-${params.offerId}`,
          data: {
            url: '/portal/offers',
            type: 'offer_finalized',
          },
        },
        { serviceId: params.serviceId }
      );
    })
  );
}

export class ReplacementOfferService {
  /**
   * Obtiene el rango de fechas de una convocatoria para validación de período cerrado.
   */
  static async getOfferPeriodRange(
    offerId: string
  ): Promise<{ fecha_inicio: Date; fecha_termino: Date } | null> {
    const offer = await ReplacementOffer.findById(offerId)
      .select('fecha_inicio fecha_termino')
      .lean();
    if (!offer) return null;
    return {
      fecha_inicio: offer.fecha_inicio,
      fecha_termino: offer.fecha_termino,
    };
  }

  /**
   * Obtiene el scoring de postulantes o la lista de búsqueda activa (contingencia) de una oferta.
   */
  static async getOfferScoring(offerId: string): Promise<{
    offerId: string;
    isCallList: boolean;
    candidates: ScoredCandidateDTO[];
  }> {
    const offer = await ReplacementOffer.findById(offerId).lean();
    if (!offer) {
      throw new AppError(404, 'Convocatoria no encontrada');
    }

    const hasApplicants =
      Array.isArray(offer.applicants) &&
      offer.applicants.some(
        (a) => a.status === 'pending' || a.status === 'selected'
      );

    let candidates: ScoredCandidateDTO[] = [];
    let isCallList = false;

    if (hasApplicants) {
      candidates = await AvailabilityService.scoreOfferApplicants(offerId);
    } else if (offer.status === 'open' || offer.status === 'finalized') {
      isCallList = true;
      const srvId = refToId(offer.serviceId);
      const posId = refToId(offer.positionId);
      candidates = await AvailabilityService.getTopEligibleCandidates(
        srvId,
        posId,
        offer.fecha_inicio,
        offer.fecha_termino
      );
    }

    return {
      offerId,
      isCallList,
      candidates,
    };
  }

  /**
   * Crea una nueva convocatoria de reemplazo y programa el delayed job idempotente en BullMQ.
   */
  static async createOffer(
    data: CreateReplacementOfferDTO,
    creatorStaffId: string
  ) {
    const saliente = await Staff.findOne({
      _id: data.id_saliente,
      isDeleted: false,
    }).lean();
    if (!saliente) {
      throw new AppError(404, 'Funcionario saliente no encontrado');
    }

    // Resolver Tipo de Turno si viene especificado
    let resolvedTurnTypeId: mongoose.Types.ObjectId | undefined = undefined;
    let resolvedSnapshotSecuencia: Array<{
      dia: number;
      turno_entrada?: string;
      turno_salida?: string;
      es_libre: boolean;
      sigla: string;
    }> = [];

    if (data.tipo_turno) {
      const { default: TurnTypeModel } = await import('../models/turn-type.model');
      const turnTypeDoc = await TurnTypeModel.findOne({
        nombre: {
          $regex: new RegExp(`^${escapeRegex(data.tipo_turno)}$`, 'i'),
        },
        deleted_at: null,
      });
      if (turnTypeDoc) {
        resolvedTurnTypeId = turnTypeDoc._id as mongoose.Types.ObjectId;
        const turnTypeObj = turnTypeDoc.toObject();
        resolvedSnapshotSecuencia =
          turnTypeObj.secuencia?.map((item: {
            dia: number;
            turno_entrada?: string;
            turno_salida?: string;
            es_libre: boolean;
            sigla: string;
            color?: string;
          }) => {
            const { color: _color, ...rest } = item;
            return rest;
          }) || [];
      }
    }

    const offer = await ReplacementOffer.create({
      ...data,
      turn_type_id: resolvedTurnTypeId,
      snapshot_secuencia: resolvedSnapshotSecuencia,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      creado_por: creatorStaffId,
      status: 'open',
      applicants: [],
    });

    const offerIdStr = offer._id.toString();
    const delayMs = Math.max(0, new Date(data.expiresAt).getTime() - Date.now());
    await replacementOfferQueue.add(
      'expireOffer',
      { offerId: offerIdStr },
      { delay: delayMs, jobId: `expire-offer-${offerIdStr}` }
    );

    socketService.emitOfferCreated(offer.serviceId.toString(), {
      offerId: offerIdStr,
      positionId: offer.positionId.toString(),
      tipo_turno: offer.tipo_turno,
      expiresAt: offer.expiresAt,
    });

    void notifyNewOfferToEligibleHonorarios({
      offerId: offerIdStr,
      serviceId: offer.serviceId.toString(),
      positionId: offer.positionId.toString(),
      tipoTurno: offer.tipo_turno,
      fechaInicio: offer.fecha_inicio,
      fechaTermino: offer.fecha_termino,
    }).catch((err: unknown) => {
      logger.error(`[ReplacementOffer] Error enviando Web Push new_offer: ${err}`);
      Sentry.captureException(err);
    });

    const plainOffer = typeof offer.toObject === 'function' ? offer.toObject() : offer;
    return {
      id: offerIdStr,
      ...plainOffer,
    };
  }

  /**
   * Obtiene convocatorias de servicio para la jefatura de escritorio con filtros.
   */
  static async getOffers(filters: { serviceId?: string; status?: string }) {
    const query: Record<string, string> = {};
    if (filters.serviceId) query.serviceId = filters.serviceId;
    if (filters.status) query.status = filters.status;

    const offers = await ReplacementOffer.find(query)
      .populate(['serviceId', 'positionId', 'id_saliente', 'creado_por'])
      .sort({ created_at: -1 })
      .lean();

    return offers.map((offer) => {
      const srv = offer.serviceId as unknown as PopulatedEntityRef | undefined;
      const pos = offer.positionId as unknown as PopulatedEntityRef | undefined;
      const creator = offer.creado_por as unknown as PopulatedEntityRef | undefined;
      return {
        id: offer._id.toString(),
        serviceId: refToId(offer.serviceId),
        serviceName: srv?.nombre || 'Servicio Hospitalario',
        positionId: refToId(offer.positionId),
        positionName: pos?.name || 'Cargo',
        status: offer.status,
        expiresAt:
          offer.expiresAt instanceof Date
            ? offer.expiresAt.toISOString()
            : offer.expiresAt,
        fecha_inicio:
          offer.fecha_inicio instanceof Date
            ? offer.fecha_inicio.toISOString()
            : offer.fecha_inicio,
        fecha_termino:
          offer.fecha_termino instanceof Date
            ? offer.fecha_termino.toISOString()
            : offer.fecha_termino,
        tipo_turno: offer.tipo_turno,
        applicantsCount: countActiveApplicants(offer.applicants),
        applicants: offer.applicants,
        id_saliente: refToId(offer.id_saliente),
        nombre_saliente: offer.apellido_saliente
          ? `${offer.nombre_saliente} ${offer.apellido_saliente}`
          : offer.nombre_saliente,
        rut_saliente: offer.rut_saliente,
        motivo: offer.motivo,
        observaciones: offer.observaciones,
        awardedStaffId: offer.awardedStaffId?.toString(),
        createdAt:
          offer.created_at instanceof Date
            ? offer.created_at.toISOString()
            : offer.created_at,
        createdBy:
          creator && creator.firstName
            ? `${creator.firstName} ${creator.lastName || ''}`.trim()
            : 'Desconocido',
      };
    });
  }

  /**
   * Obtiene convocatorias abiertas para el PWA de Honorarios (Confidencialidad Hospitalaria).
   * Exige funcionario activo, no eliminado y contractType === 'HONORARIO'.
   * Oculta id_saliente, rut_saliente, nombre_saliente, apellido_saliente y motivo.
   */
  static async getOpenOffersForHonorario(staffId: string) {
    const staff = await Staff.findOne({ _id: staffId, isDeleted: false }).lean();
    if (!staff) {
      throw new AppError(404, 'Funcionario no encontrado');
    }

    if (!staff.isActive || staff.isDeleted || staff.contractType !== 'HONORARIO') {
      throw new AppError(
        403,
        'Solo los funcionarios activos con contrato de Honorarios pueden acceder a la bolsa de reemplazos'
      );
    }

    const posId = refToId(staff.positionId);

    const offers = await ReplacementOffer.find({
      positionId: posId,
      status: 'open',
      expiresAt: { $gt: nowInChile().toDate() },
    })
      .populate(['serviceId', 'positionId'])
      .lean();

    return offers.map((offer) => {
      const srv = offer.serviceId as unknown as PopulatedEntityRef | undefined;
      const pos = offer.positionId as unknown as PopulatedEntityRef | undefined;
      const hasApplied = offer.applicants?.some(
        (a) => a.staffId?.toString() === staffId && a.status !== 'cancelled_by_staff'
      );

      return {
        id: offer._id.toString(),
        serviceId: refToId(offer.serviceId),
        serviceName: srv?.nombre || 'Servicio Hospitalario',
        positionId: refToId(offer.positionId),
        positionName: pos?.name || 'Cargo',
        status: offer.status,
        expiresAt:
          offer.expiresAt instanceof Date
            ? offer.expiresAt.toISOString()
            : offer.expiresAt,
        fecha_inicio:
          offer.fecha_inicio instanceof Date
            ? offer.fecha_inicio.toISOString()
            : offer.fecha_inicio,
        fecha_termino:
          offer.fecha_termino instanceof Date
            ? offer.fecha_termino.toISOString()
            : offer.fecha_termino,
        tipo_turno: offer.tipo_turno,
        applicantsCount: countActiveApplicants(offer.applicants),
        hasApplied: Boolean(hasApplied),
      };
    });
  }

  /**
   * Obtiene el listado de postulaciones efectuadas por el honorario autenticado.
   */
  static async getMyApplications(staffId: string) {
    const offers = await ReplacementOffer.find({
      'applicants.staffId': staffId,
    })
      .populate(['serviceId', 'positionId'])
      .lean();

    return offers.map((offer) => {
      const srv = offer.serviceId as unknown as PopulatedEntityRef | undefined;
      const pos = offer.positionId as unknown as PopulatedEntityRef | undefined;
      const myApp = offer.applicants?.find(
        (a) => a.staffId?.toString() === staffId
      );

      return {
        offerId: offer._id.toString(),
        serviceName: srv?.nombre || 'Servicio Hospitalario',
        positionName: pos?.name || 'Cargo',
        tipo_turno: offer.tipo_turno,
        fecha_inicio:
          offer.fecha_inicio instanceof Date
            ? offer.fecha_inicio.toISOString()
            : offer.fecha_inicio,
        fecha_termino:
          offer.fecha_termino instanceof Date
            ? offer.fecha_termino.toISOString()
            : offer.fecha_termino,
        offerStatus: offer.status,
        myStatus: myApp?.status || 'pending',
        appliedAt: myApp?.appliedAt,
      };
    });
  }

  /**
   * Postula atómicamente a una convocatoria abierta con pre-validación normativa.
   */
  static async applyToOffer(offerId: string, staffId: string) {
    const now = nowInChile().toDate();
    const [offer, staff] = await Promise.all([
      ReplacementOffer.findById(offerId).lean(),
      Staff.findOne({ _id: staffId, isDeleted: false }).lean(),
    ]);

    if (!offer) {
      throw new AppError(404, 'Convocatoria no encontrada');
    }

    if (offer.status !== 'open' || new Date(offer.expiresAt) <= now) {
      throw new AppError(400, 'La convocatoria no está abierta para postulaciones');
    }

    if (!staff || !staff.isActive || staff.isDeleted) {
      throw new AppError(403, 'Funcionario no habilitado');
    }

    if (staff.contractType !== 'HONORARIO') {
      throw new AppError(
        400,
        'Solo los funcionarios con contrato de Honorarios pueden postular a la bolsa'
      );
    }

    const staffPosId = refToId(staff.positionId);
    const offerPosId = refToId(offer.positionId);

    if (staffPosId !== offerPosId) {
      throw new AppError(
        400,
        'Tu cargo no coincide con el perfil requerido en esta convocatoria'
      );
    }

    const existingApplicant = offer.applicants?.find(
      (a) => a.staffId?.toString() === staffId
    );

    if (existingApplicant && existingApplicant.status !== 'cancelled_by_staff') {
      throw new AppError(400, 'Ya tienes una postulación activa para esta convocatoria');
    }

    // Pre-validación normativa: comprobar que no tenga reemplazos activos superpuestos
    const conflictingReplacements = await Replacement.find({
      id_entrante: staffId,
      fecha_inicio: { $lte: offer.fecha_termino },
      fecha_termino: { $gte: offer.fecha_inicio },
      status: { $nin: [...EXCLUDED_REPLACEMENT_STATUSES] },
    })
      .select('_id')
      .lean();

    if (conflictingReplacements.length > 0) {
      throw new AppError(
        400,
        'Conflicto normativo: Ya tienes un turno asignado en las fechas de esta convocatoria'
      );
    }

    const staffObjId = new mongoose.Types.ObjectId(staffId);

    // Actualización condicional atómica para prevenir postulaciones duplicadas concurrentes
    const updatedOffer =
      existingApplicant?.status === 'cancelled_by_staff'
        ? await ReplacementOffer.findOneAndUpdate(
            {
              _id: offerId,
              status: 'open',
              expiresAt: { $gt: now },
              applicants: {
                $elemMatch: { staffId: staffObjId, status: 'cancelled_by_staff' },
              },
            },
            {
              $set: {
                'applicants.$.status': 'pending',
                'applicants.$.appliedAt': now,
              },
            },
            { new: true }
          )
        : await ReplacementOffer.findOneAndUpdate(
            {
              _id: offerId,
              status: 'open',
              expiresAt: { $gt: now },
              'applicants.staffId': { $ne: staffObjId },
            },
            {
              $push: {
                applicants: {
                  staffId: staffObjId,
                  appliedAt: now,
                  status: 'pending',
                },
              },
            },
            { new: true }
          );

    if (!updatedOffer) {
      throw new AppError(
        400,
        'Ya tienes una postulación activa para esta convocatoria o la convocatoria ya cerró'
      );
    }

    const activeCount = countActiveApplicants(updatedOffer.applicants);
    const serviceIdStr = refToId(updatedOffer.serviceId);

    // 1. Crear alerta operacional OPS-05 en MongoDB para la campana de jefatura
    const staffName = `${staff.firstName} ${staff.lastName}`.trim();
    try {
      const alert = await Alert.create({
        ruleId: 'OPS-05',
        severity: 'medium',
        category: 'operational',
        serviceId: updatedOffer.serviceId,
        staffId: staff._id,
        date: updatedOffer.fecha_inicio,
        message: `Nuevo postulante a la bolsa de reemplazos: ${staffName} postuló a la convocatoria (${updatedOffer.tipo_turno}).`,
        context: {
          offerId: updatedOffer._id.toString(),
          applicantStaffId: staff._id.toString(),
          applicantName: staffName,
          applicantsCount: activeCount,
        },
        status: 'active',
      });

      // 2. Emitir notificación de alerta en tiempo real (campana)
      let serviceName: string | undefined;
      try {
        const srv = await Service.findById(updatedOffer.serviceId).select('nombre');
        serviceName = srv?.nombre;
      } catch (srvErr) {
        logger.warn(
          `[ReplacementOffer] No se pudo resolver nombre de servicio ${serviceIdStr}: ${srvErr}`
        );
      }

      socketService.emitAlertNew(serviceIdStr, {
        id: alert._id.toString(),
        ruleId: 'OPS-05',
        severity: 'medium',
        category: 'operational',
        serviceId: serviceIdStr,
        serviceName,
        staffId: staff._id.toString(),
        staffName,
        message: alert.message,
        status: 'active',
        createdAt: alert.created_at || new Date(),
      });
    } catch (alertErr) {
      logger.warn(`[ReplacementOffer] Error al crear alerta OPS-05: ${alertErr}`);
    }

    // 3. Emitir evento en tiempo real para actualizar contador de postulantes
    socketService.emitOfferApplied(serviceIdStr, {
      offerId: updatedOffer._id.toString(),
      applicantsCount: activeCount,
    });

    return {
      success: true,
      message: 'Postulación registrada exitosamente',
    };
  }

  /**
   * Cancela voluntariamente y de forma atómica la postulación activa del honorario.
   */
  static async withdrawApplication(offerId: string, staffId: string) {
    const staffObjId = new mongoose.Types.ObjectId(staffId);

    const updatedOffer = await ReplacementOffer.findOneAndUpdate(
      {
        _id: offerId,
        applicants: {
          $elemMatch: { staffId: staffObjId, status: 'pending' },
        },
      },
      {
        $set: { 'applicants.$.status': 'cancelled_by_staff' },
      },
      { new: true }
    );

    if (!updatedOffer) {
      const exists = await ReplacementOffer.findById(offerId).select('_id').lean();
      if (!exists) {
        throw new AppError(404, 'Convocatoria no encontrada');
      }
      throw new AppError(400, 'No tienes una postulación pendiente para cancelar');
    }

    const activeCount = countActiveApplicants(updatedOffer.applicants);
    const serviceIdStr = refToId(updatedOffer.serviceId);

    if (serviceIdStr) {
      socketService.emitOfferApplied(serviceIdStr, {
        offerId: updatedOffer._id.toString(),
        applicantsCount: activeCount,
      });

      socketService.emitOfferWithdrawnConflict(serviceIdStr, {
        offerId: updatedOffer._id.toString(),
        staffId,
        applicantsCount: activeCount,
      });

      try {
        const activeAlert = await Alert.findOne({
          ruleId: 'OPS-05',
          'context.offerId': updatedOffer._id.toString(),
          staffId,
          status: 'active',
        });
        if (activeAlert) {
          activeAlert.status = 'resolved';
          activeAlert.resolutionNote = 'Postulación retirada por el funcionario';
          activeAlert.resolvedAt = new Date();
          await activeAlert.save();

          socketService.emitAlertResolved(serviceIdStr, activeAlert._id.toString());
        }
      } catch (e) {
        logger.warn(`[ReplacementOffer] Error al resolver alerta OPS-05 en retiro: ${e}`);
      }
    }

    return {
      success: true,
      message: 'Postulación cancelada voluntariamente',
    };
  }

  /**
   * Adjudica atómicamente la convocatoria dentro de una transacción Mongoose (CAS + creación de Replacement + retiro en cascada).
   */
  static async awardOffer(offerId: string, targetStaffId: string, awardedBy: string) {
    const winnerObjId = new mongoose.Types.ObjectId(targetStaffId);
    const awardedByObjId = new mongoose.Types.ObjectId(awardedBy);

    let committedResult: {
      offerIdStr: string;
      serviceIdStr: string;
      tipoTurno: string;
      fechaInicio: Date;
      fechaTermino: Date;
      winnerIdStr: string;
      nonSelectedApplicantIds: string[];
      replacementId: mongoose.Types.ObjectId;
      idNegocio: string;
      withdrawnNotifications: Array<{ serviceId: string; offerId: string }>;
    } | null = null;

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const now = nowInChile().toDate();
        const withdrawnNotifications: Array<{ serviceId: string; offerId: string }> = [];

        const winnerStaff = await Staff.findOne({
          _id: targetStaffId,
          isDeleted: false,
        }).session(session);

        if (!winnerStaff) {
          throw new AppError(404, 'Funcionario adjudicado no encontrado');
        }

        // 1. Transición CAS atómica sobre la oferta ganadora
        const updatedOffer = await ReplacementOffer.findOneAndUpdate(
          {
            _id: offerId,
            status: { $in: ['open', 'finalized'] },
            applicants: {
              $elemMatch: { staffId: winnerObjId, status: 'pending' },
            },
          },
          {
            $set: {
              status: 'filled',
              awardedStaffId: winnerObjId,
              awardedAt: now,
            },
          },
          { new: true, session }
        );

        if (!updatedOffer) {
          const exists = await ReplacementOffer.findById(offerId)
            .select('_id')
            .session(session)
            .lean();
          if (!exists) {
            throw new AppError(404, 'Convocatoria no encontrada');
          }
          throw new AppError(
            409,
            'La convocatoria ya fue adjudicada o el postulante no está activo'
          );
        }

        const nonSelectedApplicantIds: string[] = [];
        updatedOffer.applicants.forEach((a) => {
          if (a.staffId?.toString() === targetStaffId) {
            a.status = 'selected';
          } else if (a.status === 'pending') {
            a.status = 'not_selected';
            if (a.staffId) {
              nonSelectedApplicantIds.push(a.staffId.toString());
            }
          }
        });

        // 2. Crear el registro formal en Replacement dentro de la misma transacción
        const { year } = getChileMonthYear(updatedOffer.fecha_inicio);
        const id_negocio = `REP-${year}-${updatedOffer._id.toString().slice(-4).toUpperCase()}`;

        const initialStatus =
          new Date(updatedOffer.fecha_inicio).getTime() <= now.getTime()
            ? 'EN CURSO'
            : 'PENDIENTE';

        let turnTypeId = updatedOffer.turn_type_id;
        let snapshotSecuencia = updatedOffer.snapshot_secuencia;

        if (!snapshotSecuencia || snapshotSecuencia.length === 0) {
          const { default: TurnTypeModel } = await import('../models/turn-type.model');
          const turnTypeQuery = TurnTypeModel.findOne({
            nombre: {
              $regex: new RegExp(`^${escapeRegex(updatedOffer.tipo_turno || '')}$`, 'i'),
            },
            deleted_at: null,
          });
          const turnTypeDoc =
            typeof (turnTypeQuery as { session?: (s: mongoose.ClientSession) => unknown }).session === 'function'
              ? await turnTypeQuery.session(session)
              : await turnTypeQuery;
          if (turnTypeDoc) {
            turnTypeId = turnTypeDoc._id as mongoose.Types.ObjectId;
            const turnTypeObj = turnTypeDoc.toObject();
            snapshotSecuencia =
              turnTypeObj.secuencia?.map((item: {
                dia: number;
                turno_entrada?: string;
                turno_salida?: string;
                es_libre: boolean;
                sigla: string;
                color?: string;
              }) => {
                const { color: _color, ...rest } = item;
                return rest;
              }) || [];
            updatedOffer.turn_type_id = turnTypeId;
            updatedOffer.snapshot_secuencia = snapshotSecuencia;
          }
        }

        const createdReplacements = await Replacement.create(
          [
            {
              id_negocio,
              id_saliente: updatedOffer.id_saliente,
              rut_saliente: updatedOffer.rut_saliente,
              nombre_saliente: updatedOffer.nombre_saliente,
              apellido_saliente: updatedOffer.apellido_saliente,
              id_entrante: winnerStaff._id,
              rut_entrante: winnerStaff.rut,
              nombre_entrante: winnerStaff.firstName,
              apellido_entrante: winnerStaff.lastName,
              servicio: updatedOffer.serviceId,
              fecha_inicio: updatedOffer.fecha_inicio,
              fecha_termino: updatedOffer.fecha_termino,
              motivo: updatedOffer.motivo,
              observaciones: updatedOffer.observaciones,
              tipo_turno: updatedOffer.tipo_turno,
              turn_type_id: turnTypeId,
              snapshot_secuencia: snapshotSecuencia,
              creado_por: awardedByObjId,
              status: initialStatus,
            },
          ],
          { session }
        );

        const replacement = Array.isArray(createdReplacements)
          ? createdReplacements[0]
          : createdReplacements;

        updatedOffer.replacementId = replacement._id as mongoose.Types.ObjectId;
        await updatedOffer.save({ session });

        // 3. Retiro en cascada de ofertas conflictivas dentro de la misma transacción
        const conflictingOffers = await ReplacementOffer.find({
          _id: { $ne: updatedOffer._id },
          status: 'open',
          applicants: {
            $elemMatch: { staffId: winnerObjId, status: 'pending' },
          },
        }).session(session);

        const offerStart = new Date(updatedOffer.fecha_inicio).getTime();
        const offerEnd = new Date(updatedOffer.fecha_termino).getTime();
        const twelveHoursMs = 12 * 60 * 60 * 1000;

        for (const other of conflictingOffers) {
          const otherStart = new Date(other.fecha_inicio).getTime();
          const otherEnd = new Date(other.fecha_termino).getTime();

          const isOverlap = otherStart <= offerEnd && otherEnd >= offerStart;
          const isRestConflict =
            Math.abs(otherStart - offerEnd) < twelveHoursMs ||
            Math.abs(offerStart - otherEnd) < twelveHoursMs;

          if (isOverlap || isRestConflict) {
            const applicantToWithdraw = other.applicants?.find(
              (a) => a.staffId?.toString() === targetStaffId && a.status === 'pending'
            );
            if (applicantToWithdraw) {
              applicantToWithdraw.status = 'withdrawn_conflict';
              await other.save({ session });
              withdrawnNotifications.push({
                serviceId: refToId(other.serviceId),
                offerId: other._id.toString(),
              });
            }
          }
        }

        committedResult = {
          offerIdStr: updatedOffer._id.toString(),
          serviceIdStr: refToId(updatedOffer.serviceId),
          tipoTurno: updatedOffer.tipo_turno,
          fechaInicio: updatedOffer.fecha_inicio,
          fechaTermino: updatedOffer.fecha_termino,
          winnerIdStr: winnerStaff._id.toString(),
          nonSelectedApplicantIds,
          replacementId: replacement._id as mongoose.Types.ObjectId,
          idNegocio: id_negocio,
          withdrawnNotifications,
        };
      });
    } finally {
      await session.endSession();
    }

    if (!committedResult) {
      throw new AppError(500, 'No se pudo completar la transacción de adjudicación');
    }

    const resultData = committedResult as {
      offerIdStr: string;
      serviceIdStr: string;
      tipoTurno: string;
      fechaInicio: Date;
      fechaTermino: Date;
      winnerIdStr: string;
      nonSelectedApplicantIds: string[];
      replacementId: mongoose.Types.ObjectId;
      idNegocio: string;
      withdrawnNotifications: Array<{ serviceId: string; offerId: string }>;
    };

    // ==================== POST-COMMIT (FUERA DE SESSION) ====================
    try {
      await delPattern('replacements:*');
    } catch (cacheErr) {
      logger.warn(`[ReplacementOffer] Error invalidando caché replacements:*: ${cacheErr}`);
    }

    if (resultData.serviceIdStr) {
      try {
        const dashboardService = (await import('./dashboard.service')).default;
        await dashboardService.invalidateDashboardCache(resultData.serviceIdStr);
      } catch (dashErr) {
        logger.warn(`[ReplacementOffer] Error invalidando caché dashboard: ${dashErr}`);
      }

      try {
        const alertService = (await import('./alert.service')).default;
        alertService
          .evaluateForStaff(
            resultData.winnerIdStr,
            resultData.serviceIdStr,
            resultData.fechaInicio
          )
          .catch((err) =>
            logger.error('[ReplacementOffer] Error evaluando alertas tras adjudicación:', err)
          );
      } catch (alertImportErr) {
        logger.error(
          '[ReplacementOffer] Error cargando AlertService tras adjudicación:',
          alertImportErr
        );
      }
    }

    let serviceName: string | undefined;
    try {
      const srv = await Service.findById(resultData.serviceIdStr).select('nombre');
      serviceName = srv?.nombre;
    } catch (srvErr) {
      logger.warn(
        `[ReplacementOffer] No se pudo obtener nombre de servicio ${resultData.serviceIdStr}: ${srvErr}`
      );
    }

    socketService.emitOfferAwarded(resultData.winnerIdStr, {
      offerId: resultData.offerIdStr,
      replacementId: resultData.replacementId.toString(),
      staffId: resultData.winnerIdStr,
      serviceId: resultData.serviceIdStr,
      serviceName,
      tipo_turno: resultData.tipoTurno,
      fecha_inicio: resultData.fechaInicio,
      fecha_termino: resultData.fechaTermino,
      message: `¡Felicitaciones! Has sido adjudicado/a para el reemplazo en ${serviceName || 'Servicio'} (${resultData.tipoTurno}). Revisa tus turnos en el calendario.`,
    });

    socketService.emitTurnUpdate(resultData.winnerIdStr);

    void notificationService
      .notifyShiftAssigned(resultData.winnerIdStr, {
        serviceName,
        serviceId: resultData.serviceIdStr,
        tipoTurno: resultData.tipoTurno,
        fechaInicio: resultData.fechaInicio,
        fechaTermino: resultData.fechaTermino,
      })
      .catch((err: unknown) => {
        logger.error(
          `[ReplacementOffer] Error enviando Web Push shift_assigned tras adjudicación: ${err}`
        );
        Sentry.captureException(err);
      });

    if (resultData.nonSelectedApplicantIds.length > 0) {
      void notifyOfferFinalizedToApplicants({
        offerId: resultData.offerIdStr,
        serviceId: resultData.serviceIdStr,
        serviceName,
        tipoTurno: resultData.tipoTurno,
        applicantIds: resultData.nonSelectedApplicantIds,
        reasonText: 'fue adjudicada',
      }).catch((err: unknown) => {
        logger.error(
          `[ReplacementOffer] Error notificando offer_finalized a postulantes no seleccionados: ${err}`
        );
        Sentry.captureException(err);
      });
    }

    for (const notification of resultData.withdrawnNotifications) {
      socketService.emitOfferWithdrawnConflict(notification.serviceId, {
        offerId: notification.offerId,
        staffId: targetStaffId,
        reason: 'Adjudicación en otra convocatoria colisionante',
      });
    }

    return {
      success: true,
      message: 'Convocatoria adjudicada y reemplazo creado formalmente',
      replacementId: resultData.replacementId,
      id_negocio: resultData.idNegocio,
    };
  }

  /**
   * Anula atómicamente una convocatoria por parte de la jefatura.
   */
  static async cancelOffer(offerId: string, _cancelledBy: string, reason?: string) {
    const existing = await ReplacementOffer.findById(offerId)
      .select('status observaciones')
      .lean();
    if (!existing) {
      throw new AppError(404, 'Convocatoria no encontrada');
    }

    if (existing.status === 'filled') {
      throw new AppError(400, 'No se puede cancelar una convocatoria ya adjudicada');
    }

    if (existing.status === 'cancelled') {
      throw new AppError(400, 'La convocatoria ya se encuentra cancelada');
    }

    const updateSet: Record<string, string> = { status: 'cancelled' };
    if (reason) {
      updateSet.observaciones = `${existing.observaciones || ''} [Cancelada: ${reason}]`.trim();
    }

    const updatedOffer = await ReplacementOffer.findOneAndUpdate(
      { _id: offerId, status: { $nin: ['filled', 'cancelled'] } },
      { $set: updateSet },
      { new: true }
    );

    if (!updatedOffer) {
      throw new AppError(409, 'La convocatoria ya fue adjudicada o cancelada');
    }

    socketService.emitOfferCancelled(refToId(updatedOffer.serviceId), {
      offerId: updatedOffer._id.toString(),
      status: 'cancelled',
    });

    const cancelledActiveApplicants = getActiveApplicantIds(updatedOffer.applicants);
    if (cancelledActiveApplicants.length > 0) {
      void notifyOfferFinalizedToApplicants({
        offerId: updatedOffer._id.toString(),
        serviceId: refToId(updatedOffer.serviceId),
        tipoTurno: updatedOffer.tipo_turno,
        applicantIds: cancelledActiveApplicants,
        reasonText: 'fue cancelada',
      }).catch((err: unknown) => {
        logger.error(
          `[ReplacementOffer] Error notificando offer_finalized tras cancelación: ${err}`
        );
        Sentry.captureException(err);
      });
    }

    return {
      success: true,
      message: 'Convocatoria cancelada exitosamente',
    };
  }

  /**
   * Procesa de forma idempotente la expiración de una oferta (invocado por el worker BullMQ).
   * Transición CAS open -> finalized primero; si tiene 0 postulantes activos, emite alerta OPS-04 high.
   */
  static async processOfferExpiration(offerId: string) {
    const offer = await ReplacementOffer.findOneAndUpdate(
      { _id: offerId, status: 'open' },
      { $set: { status: 'finalized' } },
      { new: true }
    );

    if (!offer) {
      return;
    }

    const activeApplicantsCount = countActiveApplicants(offer.applicants);
    if (activeApplicantsCount > 0) {
      logger.info(
        `[ReplacementOffer] Convocatoria ${offerId} finalizada con ${activeApplicantsCount} postulante(s) activo(s).`
      );
      const pendingApplicantIds = getActiveApplicantIds(offer.applicants);
      if (pendingApplicantIds.length > 0) {
        void notifyOfferFinalizedToApplicants({
          offerId: offer._id.toString(),
          serviceId: refToId(offer.serviceId),
          tipoTurno: offer.tipo_turno,
          applicantIds: pendingApplicantIds,
          reasonText: 'ha finalizado',
        }).catch((err: unknown) => {
          logger.error(
            `[ReplacementOffer] Error notificando offer_finalized tras expiración: ${err}`
          );
          Sentry.captureException(err);
        });
      }
      return;
    }

    logger.warn(
      `[ReplacementOffer] Convocatoria ${offerId} finalizó desierta (0 postulantes activos).`
    );

    const serviceIdStr = refToId(offer.serviceId);
    const alert = await Alert.create({
      ruleId: 'OPS-04',
      severity: 'high',
      category: 'operational',
      serviceId: offer.serviceId,
      date: offer.fecha_inicio,
      message: `Convocatoria de reemplazo para ${offer.tipo_turno} finalizó desierta (0 postulantes). Requiere búsqueda activa.`,
      context: {
        offerId: offer._id.toString(),
        tipo_turno: offer.tipo_turno,
      },
      status: 'active',
    });

    socketService.emitAlertNew(serviceIdStr, {
      id: alert._id.toString(),
      ruleId: 'OPS-04',
      severity: 'high',
      category: 'operational',
      serviceId: serviceIdStr,
      message: alert.message,
      context: alert.context,
      status: 'active',
      createdAt: new Date().toISOString(),
    });
  }
}

export default ReplacementOfferService;
