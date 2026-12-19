const mongoose = require('mongoose');

const eventLogSchema = new mongoose.Schema({
  vmId: { type: mongoose.Schema.Types.ObjectId, ref: 'VM', required: true },
  tenantId: { type: String, required: true },
  eventType: { type: String, enum: ['START', 'STOP', 'MIGRATE', 'TERMINATE'], required: true },
  vCpu: Number,
  ramGB: Number,
  fromHost: String,
  toHost: String,
  timestamp: { type: Date, default: Date.now }
});

module.exports = mongoose.model('EventLog', eventLogSchema);