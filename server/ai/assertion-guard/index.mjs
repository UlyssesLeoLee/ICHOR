/**
 * ATS-416 ｜ ai-assertion-guard/v1 统一入口（集成者按此导入）。
 *
 * 只读断言弱化检测与 HTTP handler；不写文件、不 spawn 进程、不发起网络，
 * 不存在自动提交/自动合并/弱化断言路径。
 */
export * from './model.mjs';
export * from './handler.mjs';
