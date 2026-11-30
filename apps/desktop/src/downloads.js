const DOWNLOAD_MESSAGES = Object.freeze({
  cancelled: "下载已取消。",
  interrupted: "下载失败，请重试。",
});

export function installDownloadFailureHandler(session, options) {
  const { notifyFailure } = options;
  const handler = (_event, item) => {
    item.once("done", (_doneEvent, state) => {
      if (state === "completed") return;
      const message = DOWNLOAD_MESSAGES[state] || DOWNLOAD_MESSAGES.interrupted;
      // 下载提示不得读取或拼接完整 URL，避免凭据进入日志或弹窗。
      void Promise.resolve(notifyFailure(message)).catch(() => {});
    });
  };
  session.on("will-download", handler);
  return () => session.removeListener?.("will-download", handler);
}
