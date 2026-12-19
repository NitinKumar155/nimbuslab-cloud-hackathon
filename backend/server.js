require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const config = require('./config/systemConfig');
const Host = require('./models/Host');
const VM = require('./models/VM');
const EventLog = require('./models/EventLog');

const app = express();
app.use(cors());
app.use(express.json());

let activePolicy = config.DEFAULT_PLACEMENT_POLICY; // "Best-Fit" or "First-Fit"

mongoose.connect(process.env.MONGO_URI)
  .then(async () => {
    console.log('MongoDB Connected');
    // Seed 4 physical hosts if not exist
    const count = await Host.countDocuments();
    if (count === 0) {
      for (let i = 1; i <= config.PHYSICAL_HOSTS; i++) {
        await Host.create({
          hostId: `host-${i}`,
          physicalCores: config.CORES_PER_HOST,
          vCpuCapacity: config.VCPU_PER_HOST,
          ramCapacityGB: config.RAM_PER_HOST_GB
        });
      }
    }
  })
  .catch(err => console.error(err));

// Helper: Calculate live free resources on every host
async function getHostUsage() {
  const hosts = await Host.find().sort('hostId');
  const runningVMs = await VM.find({ status: 'Running' });
  return hosts.map(h => {
    const vmsOnHost = runningVMs.filter(v => v.hostId === h.hostId);
    const usedVCpu = vmsOnHost.reduce((sum, v) => sum + v.vCpu, 0);
    const usedRam = vmsOnHost.reduce((sum, v) => sum + v.ramGB, 0);
    return {
      hostId: h.hostId,
      status: h.status,
      physicalCores: h.physicalCores,
      vCpuCapacity: h.vCpuCapacity,
      usedVCpu,
      freeVCpu: h.vCpuCapacity - usedVCpu,
      ramCapacityGB: h.ramCapacityGB,
      usedRam,
      freeRam: h.ramCapacityGB - usedRam
    };
  });
}

// 1. MANDATORY /health endpoint
app.get('/health', (req, res) => {
  res.json({
    roll_no: config.ROLL_NO,
    problem: config.PROBLEM_NUMBER,
    commit: process.env.GIT_COMMIT || "local-dev"
  });
});

// 2. Host Dashboard
app.get('/api/hosts', async (req, res) => {
  const usage = await getHostUsage();
  res.json({ policy: activePolicy, hosts: usage });
});

// Admin: Switch Placement Policy
app.post('/api/policy', (req, res) => {
  const { policy } = req.body;
  if (policy !== 'Best-Fit' && policy !== 'First-Fit') {
    return res.status(400).json({ error: 'Policy must be Best-Fit or First-Fit' });
  }
  activePolicy = policy;
  res.json({ message: `Placement policy updated to ${activePolicy}`, activePolicy });
});

// 3. Create VM (Best-Fit / First-Fit placement)
app.post('/api/vms', async (req, res) => {
  const { name, tenantId, vCpu, ramGB, osImage } = req.body;
  if (!config.OS_IMAGES.includes(osImage)) {
    return res.status(400).json({ error: 'Invalid OS image selected' });
  }

  const hosts = await getHostUsage();
  const candidates = hosts.filter(h => h.freeVCpu >= vCpu && h.freeRam >= ramGB);

  if (candidates.length === 0) {
    const maxFreeRam = Math.max(...hosts.map(h => h.freeRam));
    const maxFreeVCpu = Math.max(...hosts.map(h => h.freeVCpu));
    if (maxFreeRam < ramGB) {
      return res.status(400).json({ error: `Placement failed: no host has ${ramGB} GB free RAM (max available: ${maxFreeRam} GB)` });
    }
    return res.status(400).json({ error: `Placement failed: no host has ${vCpu} free vCPUs (max available: ${maxFreeVCpu} vCPU)` });
  }

  let selectedHost;
  if (activePolicy === 'Best-Fit') {
    candidates.sort((a, b) => (a.freeRam - ramGB) - (b.freeRam - ramGB));
    selectedHost = candidates[0];
  } else {
    selectedHost = candidates[0]; // First-Fit
  }

  const vm = await VM.create({ name, tenantId, hostId: selectedHost.hostId, vCpu, ramGB, osImage, status: 'Running' });
  await EventLog.create({ vmId: vm._id, tenantId, eventType: 'START', vCpu, ramGB, toHost: selectedHost.hostId });

  res.status(201).json({ message: `VM placed on ${selectedHost.hostId} using ${activePolicy}`, vm });
});

// 4. Stop / Start / Terminate VM
app.post('/api/vms/:id/action', async (req, res) => {
  const { action } = req.body; // 'stop', 'start', 'terminate'
  const vm = await VM.findById(req.params.id);
  if (!vm) return res.status(404).json({ error: 'VM not found' });

  if (action === 'stop' && vm.status === 'Running') {
    vm.status = 'Stopped';
    await vm.save();
    await EventLog.create({ vmId: vm._id, tenantId: vm.tenantId, eventType: 'STOP', vCpu: vm.vCpu, ramGB: vm.ramGB, fromHost: vm.hostId });
    return res.json({ message: 'VM stopped; resources freed on host', vm });
  }

  if (action === 'start' && vm.status === 'Stopped') {
    const hosts = await getHostUsage();
    const target = hosts.find(h => h.hostId === vm.hostId);
    if (target.freeVCpu < vm.vCpu || target.freeRam < vm.ramGB) {
      return res.status(400).json({ error: `Cannot restart: ${vm.hostId} lacks sufficient free capacity (${vm.vCpu} vCPU, ${vm.ramGB} GB RAM required)` });
    }
    vm.status = 'Running';
    vm.lastStartedAt = new Date();
    await vm.save();
    await EventLog.create({ vmId: vm._id, tenantId: vm.tenantId, eventType: 'START', vCpu: vm.vCpu, ramGB: vm.ramGB, toHost: vm.hostId });
    return res.json({ message: 'VM restarted', vm });
  }

  if (action === 'terminate' && vm.status !== 'Terminated') {
    vm.status = 'Terminated';
    await vm.save();
    await EventLog.create({ vmId: vm._id, tenantId: vm.tenantId, eventType: 'TERMINATE', vCpu: vm.vCpu, ramGB: vm.ramGB, fromHost: vm.hostId });
    return res.json({ message: 'VM terminated', vm });
  }

  res.status(400).json({ error: 'Invalid state transition' });
});

// 5. Live Migration (Admin only)
app.post('/api/vms/:id/migrate', async (req, res) => {
  const { targetHostId } = req.body;
  const vm = await VM.findById(req.params.id);
  if (!vm || vm.status !== 'Running') return res.status(400).json({ error: 'Only Running VMs can be migrated' });

  const hosts = await getHostUsage();
  const target = hosts.find(h => h.hostId === targetHostId);
  if (!target || target.freeVCpu < vm.vCpu || target.freeRam < vm.ramGB) {
    return res.status(400).json({ error: `Migration failed: ${targetHostId} does not have enough free resources` });
  }

  const fromHost = vm.hostId;
  vm.hostId = targetHostId;
  await vm.save();
  await EventLog.create({ vmId: vm._id, tenantId: vm.tenantId, eventType: 'MIGRATE', vCpu: vm.vCpu, ramGB: vm.ramGB, fromHost, toHost: targetHostId });
  res.json({ message: `Migrated from ${fromHost} to ${targetHostId}`, vm });
});

// 6. Metering & Billing (calculated purely from EventLog)
app.get('/api/billing/:tenantId', async (req, res) => {
  const events = await EventLog.find({ tenantId: req.params.tenantId }).sort('timestamp');
  const activePeriods = {};
  let totalVCpuHours = 0;
  let totalRamHours = 0;

  for (const e of events) {
    const id = e.vmId.toString();
    if (e.eventType === 'START') {
      activePeriods[id] = { start: e.timestamp, vCpu: e.vCpu, ramGB: e.ramGB };
    } else if ((e.eventType === 'STOP' || e.eventType === 'TERMINATE') && activePeriods[id]) {
      const hours = (e.timestamp - activePeriods[id].start) / (1000 * 60 * 60);
      totalVCpuHours += hours * activePeriods[id].vCpu;
      totalRamHours += hours * activePeriods[id].ramGB;
      delete activePeriods[id];
    }
  }

  const now = new Date();
  for (const id in activePeriods) {
    const hours = (now - activePeriods[id].start) / (1000 * 60 * 60);
    totalVCpuHours += hours * activePeriods[id].vCpu;
    totalRamHours += hours * activePeriods[id].ramGB;
  }

  const cost = (totalVCpuHours * config.BILLING_RATE_VCPU_PER_HR) + (totalRamHours * config.BILLING_RATE_RAM_PER_HR);
  res.json({
    tenantId: req.params.tenantId,
    vCpuHours: Number(totalVCpuHours.toFixed(4)),
    ramHours: Number(totalRamHours.toFixed(4)),
    totalBillINR: Number(cost.toFixed(2))
  });
});

// 7. Tenant Isolation: Get VMs
app.get('/api/vms', async (req, res) => {
  const { role, tenantId } = req.query;
  const filter = role === 'admin' ? {} : { tenantId };
  const vms = await VM.find(filter).sort('-lastStartedAt');
  res.json(vms);
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`NimbusLab API running on port ${PORT}`));
const path = require("path");
app.use(express.static(path.join(__dirname, "..")));
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "index.html"));
});