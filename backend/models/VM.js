const mongoose = require('mongoose');

const vmSchema = new mongoose.Schema({
  name: { type: String, required: true },
  tenantId: { type: String, required: true },
  hostId: { type: String, required: true },
  vCpu: { type: Number, required: true },
  ramGB: { type: Number, required: true },
  osImage: { type: String, required: true },
  status: { type: String, enum: ['Running', 'Stopped', 'Terminated'], default: 'Running' },
  lastStartedAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('VM', vmSchema);