import mongoose, { Document, Schema } from "mongoose";

export interface IPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  createdAt: Date;
}

export interface IStaff extends Document {
  rut: string;
  firstName: string;
  lastName: string;
  birthDate: Date;
  address: string;
  phone: string;
  email: string;
  city: string;
  contractType: string;
  isActive: boolean;
  roleId: mongoose.Types.ObjectId;
  positionId: mongoose.Types.ObjectId;
  notificationPreferences?: {
    shiftReminders: boolean;
    shiftChanges: boolean;
    openCallsEnabled: boolean;
    preferredServices: mongoose.Types.ObjectId[];
    quietHours: {
      enabled: boolean;
      start: string;
      end: string;
    };
  };
  pushSubscriptions?: IPushSubscription[];
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const StaffSchema: Schema = new Schema(
  {
    rut: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    firstName: {
      type: String,
      required: true,
      trim: true,
    },
    lastName: {
      type: String,
      required: true,
      trim: true,
    },
    birthDate: { type: Date, required: true },
    address: { type: String, trim: true, required: true },
    phone: { type: String, trim: true, required: true },
    email: { type: String, trim: true, lowercase: true, required: true },
    city: { type: String, trim: true, required: true },
    contractType: {
      type: String,
      enum: ["CONTRATA", "PLANTA", "HONORARIO"],
      required: true,
    },
    isActive: { type: Boolean, default: true, required: true },
    roleId: {
      type: Schema.Types.ObjectId,
      ref: "Role",
      required: true,
    },
    positionId: {
      type: Schema.Types.ObjectId,
      ref: "Position",
      required: true,
    },
    notificationPreferences: {
      shiftReminders: { type: Boolean, default: true },
      shiftChanges: { type: Boolean, default: true },
      openCallsEnabled: { type: Boolean, default: true },
      preferredServices: [{ type: Schema.Types.ObjectId, ref: "Service" }],
      quietHours: {
        enabled: { type: Boolean, default: true },
        start: { type: String, default: "22:00" },
        end: { type: String, default: "07:00" },
      },
    },
    pushSubscriptions: {
      type: [
        {
          _id: false,
          endpoint: { type: String, required: true, trim: true },
          keys: {
            p256dh: { type: String, required: true },
            auth: { type: String, required: true },
          },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
      select: false,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  },
);

export const STAFF_AUDIT_FIELDS = [
  "rut",
  "firstName",
  "lastName",
  "email",
  "phone",
  "contractType",
  "isActive",
  "roleId",
  "positionId",
];

export default mongoose.model<IStaff>("Staff", StaffSchema);
