module.exports = {
  ROLL_NO: "2503215300130",
  PROBLEM_NUMBER: 1,
  PHYSICAL_HOSTS: 4,
  CORES_PER_HOST: 16,
  RAM_PER_HOST_GB: 32,
  CPU_OVERCOMMIT_RATIO: 1.5, // 16 * 1.5 = 24 vCPU per host
  VCPU_PER_HOST: 24,
  RAM_OVERCOMMIT_ALLOWED: false,
  DEFAULT_PLACEMENT_POLICY: "Best-Fit", // Admin can switch to "First-Fit"
  BILLING_RATE_VCPU_PER_HR: 3.0, // ₹3 per vCPU-hour
  BILLING_RATE_RAM_PER_HR: 0.5,  // ₹0.50 per GB-hour
  OS_IMAGES: [
    "Ubuntu 22.04 LTS",
    "Debian 12",
    "CentOS Stream 9",
    "Alpine Linux 3.19"
  ]
};