import { Request, Response, NextFunction } from 'express';
import ReplacementOfferService from '../services/replacement-offer.service';
import { AuthRequest } from '../middleware/authentication.middleware';
import { checkPeriodLock } from '../middleware/period-lock.middleware';
import { getChileMonthYear } from '../utils/date.util';
import { AppError } from '../errors/app-error';

function extractStaffId(req: Request): string {
  const staff = (req as AuthRequest).staff as
    | { _id?: { toString(): string }; id?: string }
    | undefined;
  return staff?._id?.toString() || staff?.id || '';
}

async function checkOfferDatesPeriodLock(
  req: AuthRequest,
  res: Response,
  fechaInicio: Date | string,
  fechaTermino: Date | string,
  staffId: string
): Promise<boolean> {
  const startMY = getChileMonthYear(fechaInicio);
  const startAllowed = await checkPeriodLock(
    req,
    res,
    startMY.month,
    startMY.year,
    staffId
  );
  if (!startAllowed) return false;

  const endMY = getChileMonthYear(fechaTermino);
  if (endMY.month !== startMY.month || endMY.year !== startMY.year) {
    const endAllowed = await checkPeriodLock(
      req,
      res,
      endMY.month,
      endMY.year,
      staffId
    );
    if (!endAllowed) return false;
  }

  return true;
}

export const createOfferHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const creatorStaffId = extractStaffId(req);
    const allowed = await checkOfferDatesPeriodLock(
      req as AuthRequest,
      res,
      req.body.fecha_inicio,
      req.body.fecha_termino,
      String(req.body.id_saliente || creatorStaffId)
    );
    if (!allowed) return;

    const result = await ReplacementOfferService.createOffer(req.body, creatorStaffId);
    return res.status(201).json({
      success: true,
      message: 'Convocatoria de reemplazo creada exitosamente',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

export const getOffersHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const { serviceId, status } = req.query;
    const data = await ReplacementOfferService.getOffers({
      serviceId: serviceId ? String(serviceId) : undefined,
      status: status ? String(status) : undefined,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return next(error);
  }
};

export const cancelOfferHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const staffId = extractStaffId(req);
    const result = await ReplacementOfferService.cancelOffer(
      req.params.id,
      staffId,
      req.body?.reason
    );
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

export const awardOfferHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const awardedBy = extractStaffId(req);
    const { targetStaffId } = req.body;

    const offerRange = await ReplacementOfferService.getOfferPeriodRange(req.params.id);
    if (!offerRange) {
      throw new AppError(404, 'Convocatoria no encontrada');
    }

    const allowed = await checkOfferDatesPeriodLock(
      req as AuthRequest,
      res,
      offerRange.fecha_inicio,
      offerRange.fecha_termino,
      String(targetStaffId)
    );
    if (!allowed) return;

    const result = await ReplacementOfferService.awardOffer(
      req.params.id,
      targetStaffId,
      awardedBy
    );
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

export const getOpenOffersHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const staffId = extractStaffId(req);
    const data = await ReplacementOfferService.getOpenOffersForHonorario(staffId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return next(error);
  }
};

export const getMyApplicationsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const staffId = extractStaffId(req);
    const data = await ReplacementOfferService.getMyApplications(staffId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return next(error);
  }
};

export const applyOfferHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const staffId = extractStaffId(req);
    const result = await ReplacementOfferService.applyToOffer(req.params.id, staffId);
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

export const withdrawOfferHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const staffId = extractStaffId(req);
    const result = await ReplacementOfferService.withdrawApplication(
      req.params.id,
      staffId
    );
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

export const getOfferScoringHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = await ReplacementOfferService.getOfferScoring(req.params.id);
    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    return next(error);
  }
};
