// Timer in a worker so tracking isn't throttled when the window is in the background.
setInterval(() => postMessage(0), 16);
