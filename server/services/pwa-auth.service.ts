import crypto from 'crypto';
import Staff from '../models/staff.model';
import * as redisConfig from '../config/redis.config';
import notificationService from './notification.service';
import jwt from 'jsonwebtoken';
import { PwaStaffProfileDTO, RequestOtpResponseDTO } from '../types/pwa-auth.types';
import logger from '../config/logger.config';
import env from '../config/env.config';
import { maskPhone, maskRut } from '../utils/mask.util';

export { maskPhone, maskRut };

export const PORTAL_JWT_SECRET = env.JWT_PORTAL_SECRET;

export const normalizeRut = (rut: string): string => {
  const cleaned = rut.replace(/[\.\s]/g, '').toUpperCase();
  if (!cleaned.includes('-') && cleaned.length >= 8) {
    const cuerpo = cleaned.slice(0, -1);
    const dv = cleaned.slice(-1);
    return `${cuerpo}-${dv}`;
  }
  return cleaned;
};

export class PwaAuthService {
  static async requestOtp(rut: string): Promise<RequestOtpResponseDTO> {
    const cleanRut = normalizeRut(rut);
    const rateLimitKey = `pwa:otp:ratelimit:${cleanRut}`;

    const attempts = await redisConfig.get(rateLimitKey);
    if (attempts && Number(attempts) >= 3) {
      const error: any = new Error('Has superado el límite de intentos. Por favor espera unos minutos.');
      error.status = 429;
      throw error;
    }

    const staff = await Staff.findOne({
      $or: [{ rut: rut.trim().toUpperCase() }, { rut: cleanRut }],
      isActive: true,
      isDeleted: { $ne: true },
    }).populate('positionId');

    if (!staff) {
      const error: any = new Error('Funcionario no encontrado o inactivo');
      error.status = 404;
      throw error;
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpKey = `pwa:otp:${cleanRut}`;

    // TTL de 10 minutos (600s)
    await redisConfig.set(otpKey, otp, 600);

    const currentAttempts = attempts ? Number(attempts) : 0;
    await redisConfig.set(rateLimitKey, currentAttempts + 1, 600);

    if (env.isLocal) {
      logger.info('\n======================================================');
      logger.info(`📱 [LOCAL ONLY] WhatsApp OTP para ${cleanRut}: ${otp}`);
      logger.info('======================================================\n');
    } else {
      logger.info(`[PWA-OTP] Código de verificación generado para RUT ${maskRut(cleanRut)}`);
    }

    const wasDelivered = await notificationService.sendOTP(staff.phone, otp);

    const maskedPhone = maskPhone(staff.phone);

    const message = wasDelivered
      ? 'Código de verificación enviado a tu número de WhatsApp.'
      : env.isLocal
        ? 'No fue posible entregar el mensaje por WhatsApp. Si estás en entorno local, revisa la consola del servidor.'
        : 'No fue posible entregar el mensaje por WhatsApp en este momento. Por favor intenta nuevamente en unos minutos.';

    return {
      success: true,
      message,
      maskedPhone,
      expiresInSeconds: 600,
      resendCooldownSeconds: 60,
      deliveryStatus: wasDelivered ? 'sent' : 'failed',
    };
  }

  static async verifyOtp(
    rut: string,
    otp: string
  ): Promise<{ token: string; profile: PwaStaffProfileDTO }> {
    const cleanRut = normalizeRut(rut);
    const otpKey = `pwa:otp:${cleanRut}`;
    const verifyAttemptsKey = `pwa:verify_attempts:${cleanRut}`;

    const failedAttempts = await redisConfig.get(verifyAttemptsKey);
    if (failedAttempts && Number(failedAttempts) >= 5) {
      await redisConfig.del(otpKey);
      const error: any = new Error(
        'Has superado el límite de intentos de verificación. Solicita un nuevo código.'
      );
      error.status = 429;
      throw error;
    }

    const storedOtp = await redisConfig.get(otpKey);
    if (!storedOtp || storedOtp !== otp) {
      const currentFailed = failedAttempts ? Number(failedAttempts) : 0;
      await redisConfig.set(verifyAttemptsKey, currentFailed + 1, 600);
      const error: any = new Error('Código de verificación inválido o expirado');
      error.status = 400;
      throw error;
    }

    await redisConfig.del(otpKey);
    await redisConfig.del(verifyAttemptsKey);

    const staff = await Staff.findOne({
      $or: [{ rut: rut.trim().toUpperCase() }, { rut: cleanRut }],
      isActive: true,
      isDeleted: { $ne: true },
    }).populate('positionId');

    if (!staff) {
      const error: any = new Error('Funcionario no encontrado o inactivo');
      error.status = 404;
      throw error;
    }

    const secret = env.JWT_PORTAL_SECRET || PORTAL_JWT_SECRET;

    const token = jwt.sign(
      {
        staffId: staff._id.toString(),
        rut: staff.rut,
      },
      secret,
      { expiresIn: '30d' }
    );

    const position: any = staff.positionId;
    const profile: PwaStaffProfileDTO = {
      id: staff._id.toString(),
      rut: staff.rut,
      firstName: staff.firstName,
      lastName: staff.lastName,
      fullName: `${staff.firstName} ${staff.lastName}`.trim(),
      phone: staff.phone,
      email: staff.email,
      contractType: staff.contractType as any,
      positionId: position?._id ? position._id.toString() : (position?.toString() || ''),
      positionName: position?.name || '',
      estamento: position?.estamento || 'PROFESIONAL',
    };

    return { token, profile };
  }

  static async getMe(staffId: string): Promise<PwaStaffProfileDTO> {
    const staff = await Staff.findById(staffId).populate('positionId');
    if (!staff || !staff.isActive || staff.isDeleted) {
      const error: any = new Error('Funcionario no encontrado o inactivo');
      error.status = 404;
      throw error;
    }

    const position: any = staff.positionId;
    return {
      id: staff._id.toString(),
      rut: staff.rut,
      firstName: staff.firstName,
      lastName: staff.lastName,
      fullName: `${staff.firstName} ${staff.lastName}`.trim(),
      phone: staff.phone,
      email: staff.email,
      contractType: staff.contractType as any,
      positionId: position?._id ? position._id.toString() : (position?.toString() || ''),
      positionName: position?.name || '',
      estamento: position?.estamento || 'PROFESIONAL',
    };
  }
}

export default PwaAuthService;
