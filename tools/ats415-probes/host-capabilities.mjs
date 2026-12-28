/**
 * ATS-415 只读宿主能力探测（探针/IT 层兼容入口；单一真源在 server/ai/isolation/）。
 * 不启动 Docker、不调用 wsl.exe。
 */
export { probeHostCapabilities } from '../../server/ai/host-capabilities.mjs';
