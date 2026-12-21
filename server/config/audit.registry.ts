import { STAFF_AUDIT_FIELDS } from "../models/staff.model";
import { REPLACEMENT_AUDIT_FIELDS } from "../models/replacement.model";
import { TURN_TYPE_AUDIT_FIELDS } from "../models/turn-type.model";
import { TURN_SIGLA_AUDIT_FIELDS } from "../models/turn-sigla.model";
import { ACCOUNT_AUDIT_FIELDS } from "../models/account.model";
import { ROLE_AUDIT_FIELDS } from "../models/role.model";
import { POSITION_AUDIT_FIELDS } from "../models/position.model";
import { SERVICE_AUDIT_FIELDS } from "../models/service.model";

const TURN_ASSIGNMENT_AUDIT_FIELDS = [
  "staffId",
  "service",
  "turn_type",
  "start_date",
  "end_date",
  "snapshot_secuencia",
];

const SHIFT_EXCEPTION_AUDIT_FIELDS = [
  "assignment_id",
  "assignment_model",
  "date",
  "original_type",
  "override_type",
  "reason",
];

const PERIOD_AUDIT_FIELDS = [
  "month",
  "year",
  "status",
  "closedAt",
  "closedBy",
];

const REPLACEMENT_OFFER_AUDIT_FIELDS = [
  "serviceId",
  "positionId",
  "id_saliente",
  "motivo",
  "tipo_turno",
  "fecha_inicio",
  "fecha_termino",
  "status",
  "awardedStaffId",
  "replacementId",
  "expiresAt",
];

/**
 * Registry of auditable fields per model.
 * Any field not present in this list will be ignored during audit diff generation.
 */
export const AUDIT_WHITELISTS = {
  Staff: STAFF_AUDIT_FIELDS,
  Replacement: REPLACEMENT_AUDIT_FIELDS,
  TurnType: TURN_TYPE_AUDIT_FIELDS,
  TurnSigla: TURN_SIGLA_AUDIT_FIELDS,
  Account: ACCOUNT_AUDIT_FIELDS,
  Role: ROLE_AUDIT_FIELDS,
  Position: POSITION_AUDIT_FIELDS,
  Service: SERVICE_AUDIT_FIELDS,
  TurnAssignment: TURN_ASSIGNMENT_AUDIT_FIELDS,
  ShiftException: SHIFT_EXCEPTION_AUDIT_FIELDS,
  Period: PERIOD_AUDIT_FIELDS,
  ReplacementOffer: REPLACEMENT_OFFER_AUDIT_FIELDS,
};

export type AuditModelName = keyof typeof AUDIT_WHITELISTS;
