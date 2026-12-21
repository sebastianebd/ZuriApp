import Service from "../models/service.model";
import Staff from "../models/staff.model";
import Counter from "../models/counter.model";
import auditService from "../services/audit.service";
import dashboardService from "./dashboard.service";
import { AppError } from "../errors/app-error";
import { escapeRegex } from "../utils/regex";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../constants/audit.constants";
import logger from "../config/logger.config";

/**
 * Servicio para gestionar los "Servicios Clínicos/Hospitalarios".
 * NO debe confundirse conceptualmente con la capa base de "Servicios (Business Logic)".
 */

async function getServices() {
  const query = { deleted_at: null };
  return await Service.find(query)
    .populate("jefe_servicio", "firstName lastName rut email")
    .populate("supervisor", "firstName lastName rut email")
    .populate("coordinadores", "firstName lastName rut email")
    .populate("jefes_turno", "firstName lastName rut email")
    .sort({ nombre: 1 });
}

async function createService(validatedData: any, currentUser: any) {
  const existing = await Service.findOne({
    nombre: { $regex: new RegExp(`^${escapeRegex(validatedData.nombre)}$`, "i") },
    deleted_at: null,
  });

  if (existing) {
    throw new AppError(409, "El servicio ya existe");
  }

  const words = validatedData.nombre.trim().split(/\s+/);
  let prefix = "";
  if (words.length === 1) {
    prefix = words[0].substring(0, 3).toUpperCase();
  } else {
    const first = words[0].substring(0, 1);
    const second = words[1].substring(0, 2);
    prefix = (first + second).toUpperCase();
  }

  const counter = await Counter.findByIdAndUpdate(
    { _id: "service_code" },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
  const sequence = counter.seq;
  const codigo = `${prefix}-${sequence.toString().padStart(3, "0")}`;

  const service = await Service.create({ ...validatedData, codigo });

  if (currentUser) {
    await auditService.logAction(
      AUDIT_ACTIONS.CREAR,
      AUDIT_MODULES.SERVICIOS,
      currentUser,
      `Creó el servicio: ${service.nombre} (${service.codigo})`,
      service,
      service._id.toString(),
    );
  }

  return service;
}

async function updateService(id: string, validatedData: any, currentUser: any) {
  const existing = await Service.findOne({
    nombre: { $regex: new RegExp(`^${escapeRegex(validatedData.nombre)}$`, "i") },
    _id: { $ne: id },
    deleted_at: null,
  });

  if (existing) {
    throw new AppError(409, "Ya existe un servicio con este nombre");
  }

  const currentService = await Service.findOne({ _id: id, deleted_at: null })
    .populate("jefe_servicio")
    .populate("supervisor")
    .populate("coordinadores")
    .populate("jefes_turno");

  if (!currentService) {
    throw new AppError(404, "Servicio no encontrado");
  }

  const service = await Service.findOneAndUpdate(
    { _id: id, deleted_at: null },
    validatedData,
    { new: true },
  )
    .populate("jefe_servicio", "firstName lastName rut email")
    .populate("supervisor", "firstName lastName rut email")
    .populate("coordinadores", "firstName lastName rut email")
    .populate("jefes_turno", "firstName lastName rut email");

  try {
    if (service && currentUser) {
      const changes: string[] = [];

      // Precarga en lote de Staff referenciados para evitar N+1 en auditoría
      const staffIdsToLookup = new Set<string>();
      const collectId = (val: unknown) => {
        if (typeof val === "string" && /^[0-9a-fA-F]{24}$/.test(val)) {
          staffIdsToLookup.add(val);
        }
      };
      for (const field of ["jefe_servicio", "supervisor"]) {
        collectId(validatedData[field]);
      }
      for (const field of ["coordinadores", "jefes_turno"]) {
        const list = validatedData[field] || [];
        if (Array.isArray(list)) {
          list.forEach(collectId);
        }
      }

      const staffNameMap = new Map<string, string>();
      if (staffIdsToLookup.size > 0) {
        const staffDocs = await Staff.find({
          _id: { $in: Array.from(staffIdsToLookup) },
        })
          .select("firstName lastName")
          .lean();
        staffDocs.forEach((s: any) => {
          staffNameMap.set(s._id.toString(), `${s.firstName} ${s.lastName}`);
        });
      }

      const getName = (val: any): string => {
        if (!val) return "Sin asignar";
        if (typeof val === "object" && val.firstName) {
          return `${val.firstName} ${val.lastName}`;
        }
        if (typeof val === "string") {
          return staffNameMap.get(val) || val;
        }
        return String(val);
      };

      for (const field of ["nombre", "centro_costo", "ubicacion", "anexo", "email", "activo"]) {
        const oldVal = (currentService as any)[field];
        const newVal = (validatedData as any)[field];
        if (oldVal != newVal && newVal !== undefined) {
          const fmt = (v: any) => (typeof v === "boolean" ? (v ? "Sí" : "No") : v || "Vacio");
          changes.push(`${field}: ${fmt(oldVal)} -> ${fmt(newVal)}`);
        }
      }

      for (const field of ["jefe_servicio", "supervisor"]) {
        const oldObj = (currentService as any)[field];
        const oldId = oldObj && oldObj._id ? oldObj._id.toString() : null;
        const newId = (validatedData as any)[field] || null;

        if (oldId !== newId) {
          changes.push(`${field}: ${getName(oldObj)} -> ${getName(newId)}`);
        }
      }

      for (const field of ["coordinadores", "jefes_turno"]) {
        const oldList = ((currentService as any)[field] || []).map((u: any) =>
          u && u._id ? u._id.toString() : String(u),
        );
        const newList = (validatedData as any)[field] || [];
        const isSame =
          oldList.length === newList.length &&
          oldList.every((oid: string) => newList.includes(oid));

        if (!isSame) {
          const oldNames = ((currentService as any)[field] || [])
            .map((u: any) =>
              u && u.firstName ? `${u.firstName} ${u.lastName}` : "Desconocido",
            )
            .join(", ");
          const newNames = newList.map((nid: string) => getName(nid)).join(", ");
          changes.push(
            `${field}: ${oldNames || "Sin asignar"} -> ${newNames || "Sin asignar"}`,
          );
        }
      }

      if (changes.length > 0) {
        const detailsStr = ` (Cambios: ${changes.join(", ")})`;
        const manualOld = {
          _id: currentService._id,
          nombre: currentService.nombre,
          jefe_servicio: (currentService.jefe_servicio as any)?._id,
          supervisor: (currentService.supervisor as any)?._id,
          coordinadores: (currentService.coordinadores || []).map((u: any) =>
            u && u._id ? u._id : u,
          ),
          jefes_turno: (currentService.jefes_turno || []).map((u: any) =>
            u && u._id ? u._id : u,
          ),
          centro_costo: currentService.centro_costo,
          ubicacion: currentService.ubicacion,
          anexo: currentService.anexo,
          email: currentService.email,
          activo: currentService.activo,
        };

        await auditService.logAction(
          AUDIT_ACTIONS.MODIFICAR,
          AUDIT_MODULES.SERVICIOS,
          currentUser,
          `Modificó el servicio: ${service.nombre}${detailsStr}`,
          { old: manualOld, new: validatedData },
          service._id.toString(),
        );
      }
    }
  } catch (auditError: any) {
    logger.warn(
      `[ServiceService] Error registrando auditoría en updateService (${id}): ${auditError?.message || auditError}`,
    );
  }

  await dashboardService.invalidateDashboardCache(id);

  return service;
}

async function deleteService(id: string, currentUser: any) {
  const service = await Service.findOneAndUpdate(
    { _id: id, deleted_at: null },
    { deleted_at: new Date(), activo: false },
    { new: true },
  );

  if (!service) {
    throw new AppError(404, "Servicio no encontrado");
  }

  if (currentUser) {
    await auditService.logAction(
      AUDIT_ACTIONS.ELIMINAR,
      AUDIT_MODULES.SERVICIOS,
      currentUser,
      `Eliminó el Servicio ${service.nombre} (${service.codigo})`,
      null,
      service._id.toString(),
    );
  }

  await dashboardService.invalidateDashboardCache(id);

  return service;
}

async function updateServiceStaffing(
  id: string,
  payload: {
    dotacion_minima?: any[];
    umbrales_cobertura?: { verde: number; amarillo: number };
  },
  user: {
    staffId?: string;
    role?: { level?: number; permissions?: string[] };
  },
  currentAccount?: any,
) {
  const service = await Service.findOne({ _id: id, deleted_at: null });
  if (!service) {
    throw new AppError(404, "Servicio no encontrado");
  }

  const isGlobalAdmin =
    user.role?.level === 100 || user.role?.permissions?.includes("service.update");
  const isChief =
    Boolean(user.staffId) &&
    (service.jefe_servicio?.toString() === user.staffId ||
      service.supervisor?.toString() === user.staffId ||
      service.coordinadores?.some((c: any) => c.toString() === user.staffId));

  if (!isGlobalAdmin && !isChief) {
    throw new AppError(
      403,
      "No tiene permisos para modificar la dotación de este servicio",
    );
  }

  const oldSnapshot = {
    dotacion_minima: service.dotacion_minima,
    umbrales_cobertura: service.umbrales_cobertura,
  };

  if (payload.dotacion_minima !== undefined) {
    service.dotacion_minima = payload.dotacion_minima;
  }
  if (payload.umbrales_cobertura !== undefined) {
    service.umbrales_cobertura = payload.umbrales_cobertura;
  }

  await service.save();

  if (currentAccount) {
    try {
      await auditService.logAction(
        AUDIT_ACTIONS.MODIFICAR,
        AUDIT_MODULES.SERVICIOS,
        currentAccount,
        `Actualizó dotación/umbrales del servicio ${service.nombre}`,
        {
          old: oldSnapshot,
          new: {
            dotacion_minima: service.dotacion_minima,
            umbrales_cobertura: service.umbrales_cobertura,
          },
        },
        service._id.toString(),
      );
    } catch (auditError: any) {
      logger.warn(
        `[ServiceService] Error registrando auditoría en updateServiceStaffing (${id}): ${auditError?.message || auditError}`,
      );
    }
  }

  await dashboardService.invalidateDashboardCache(id);

  return service;
}

export default {
  getServices,
  createService,
  updateService,
  deleteService,
  updateServiceStaffing,
};
