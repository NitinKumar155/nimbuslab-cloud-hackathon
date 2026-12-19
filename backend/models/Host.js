const mongoose = require('mongoose');

const hostSchema = new mongoose.Schema({
  hostId: { type: String, required: true, unique: true }, // host-1 .. host-4
  physicalCores: Number,
  vCpuCapacity: Number,
  ramCapacityGB: Number,
  status: { type: String, enum: ['ACTIVE', 'POWERED_OFF'], default: 'ACTIVE' }
});

module.exports = mongoose.model('Host', hostSchema);