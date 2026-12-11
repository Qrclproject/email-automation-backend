import mongoose, { Schema, Document } from 'mongoose';

export interface ISystemSettings extends Document {
  batchSize: number;
  intervalSeconds: number;
  isGloballyPaused: boolean;
}

const systemSettingsSchema: Schema = new Schema({
  batchSize: { type: Number, default: 25 },
  intervalSeconds: { type: Number, default: 30 },
  isGloballyPaused: { type: Boolean, default: false },
}, { timestamps: true });

export default mongoose.model<ISystemSettings>('SystemSettings', systemSettingsSchema); 