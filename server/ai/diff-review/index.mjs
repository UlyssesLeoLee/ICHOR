/**
 * ATS-407 ｜ ai-diff-review/v1 统一入口（集成者按此导入）。
 *
 * 只读审查模型与 HTTP handler；不写文件、不 spawn 进程、不发起网络，
 * 不存在采纳/应用/合并/提交/执行路径。
 */
export * from './model.mjs';
export * from './handler.mjs';
