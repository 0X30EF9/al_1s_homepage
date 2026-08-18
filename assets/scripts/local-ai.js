(() => {
  const root = document.querySelector('#local-ai');
  if (!root) return;

  const panel = root.querySelector('#local-ai-panel');
  const toggleButton = root.querySelector('.local-ai-toggle');
  const closeButton = root.querySelector('[data-ai-close]');
  const clearButton = root.querySelector('[data-ai-clear]');
  const form = root.querySelector('[data-ai-form]');
  const input = root.querySelector('[data-ai-input]');
  const sendButton = root.querySelector('[data-ai-send]');
  const messagesView = root.querySelector('[data-ai-messages]');
  const connectionText = root.querySelector('[data-ai-connection-text]');

  if (!panel || !toggleButton || !closeButton || !clearButton || !form || !input || !sendButton || !messagesView || !connectionText) {
    return;
  }

  const endpoint = 'http://localhost:11434/v1/chat/completions';
  const model = 'qwen2.5:3b';
  const maxHistoryMessages = 20;
  const systemMessage = {
    role: 'system',
    content: '你是 AL-1S 个人主页里的本地 AI 助手。请用清晰、简洁、友好的中文回答；如果用户询问主页内容，可以根据页面中的机器人、嵌入式和项目背景进行回答。'
  };
  let conversation = [systemMessage];
  let isOpen = false;
  let isBusy = false;

  const setConnectionState = (state, text) => {
    root.classList.toggle('is-ready', state === 'ready');
    root.classList.toggle('is-error', state === 'error');
    connectionText.textContent = text;
  };

  const scrollMessagesToBottom = () => {
    messagesView.scrollTop = messagesView.scrollHeight;
  };

  const addMessage = (role, content) => {
    const message = document.createElement('div');
    message.className = `local-ai-message ${role}`;
    message.textContent = content;
    messagesView.append(message);
    scrollMessagesToBottom();
    return message;
  };

  const addLoadingMessage = () => {
    const loading = document.createElement('div');
    loading.className = 'local-ai-message assistant loading';
    loading.setAttribute('aria-label', 'AI 正在思考');
    loading.innerHTML = '<span></span><span></span><span></span>';
    messagesView.append(loading);
    scrollMessagesToBottom();
    return loading;
  };

  const trimConversation = () => {
    if (conversation.length <= maxHistoryMessages + 1) return;
    conversation = [systemMessage, ...conversation.slice(-maxHistoryMessages)];
  };

  const setBusy = (busy) => {
    isBusy = busy;
    input.disabled = busy;
    sendButton.disabled = busy;
    sendButton.textContent = busy ? '请求中' : '发送';
  };

  const getAssistantContent = (data) => {
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('模型返回了空消息');
    }
    return content.trim();
  };

  const getRequestError = (error) => {
    if (error.name === 'AbortError') return '请求超时：本地模型响应时间过长。';
    if (error instanceof TypeError) return '无法连接 Ollama：请确认服务正在运行，并检查浏览器跨域设置。';
    return error.message || '本地模型请求失败。';
  };

  const openPanel = (open) => {
    isOpen = open;
    root.classList.toggle('is-open', open);
    toggleButton.setAttribute('aria-expanded', String(open));
    panel.toggleAttribute('inert', !open);
    panel.setAttribute('aria-hidden', String(!open));

    if (open) {
      setConnectionState('ready', `已配置 ${model} · localhost:11434`);
      window.setTimeout(() => {
        if (isOpen) input.focus({ preventScroll: true });
      }, 460);
    }
  };

  const clearConversation = () => {
    if (isBusy) return;
    conversation = [systemMessage];
    messagesView.innerHTML = '';
    addMessage('assistant', '对话已清空。你好，我是运行在你本机上的 Qwen。');
    addMessage('system', '本地请求不会发送到第三方云端');
    setConnectionState('ready', `已配置 ${model} · localhost:11434`);
  };

  const requestAssistant = async (content) => {
    conversation.push({ role: 'user', content });
    trimConversation();

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 60000);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: conversation,
          stream: false
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error(`Ollama 返回 HTTP ${response.status}`);
      }

      const data = await response.json();
      const assistantContent = getAssistantContent(data);
      conversation.push({ role: 'assistant', content: assistantContent });
      trimConversation();
      return assistantContent;
    } finally {
      window.clearTimeout(timeout);
    }
  };

  const submitMessage = async () => {
    const content = input.value.trim();
    if (!content || isBusy) return;

    input.value = '';
    addMessage('user', content);
    const loadingMessage = addLoadingMessage();
    setBusy(true);
    setConnectionState('ready', `正在调用 ${model} · 本地推理中`);

    try {
      const assistantContent = await requestAssistant(content);
      loadingMessage.remove();
      addMessage('assistant', assistantContent);
      setConnectionState('ready', `已连接 ${model} · 本地推理完成`);
    } catch (error) {
      loadingMessage.remove();
      addMessage('system', getRequestError(error));
      setConnectionState('error', '连接失败 · 请检查 Ollama 服务');
    } finally {
      setBusy(false);
      input.focus({ preventScroll: true });
    }
  };

  toggleButton.addEventListener('click', () => openPanel(!isOpen));
  closeButton.addEventListener('click', () => {
    openPanel(false);
    toggleButton.focus();
  });
  clearButton.addEventListener('click', clearConversation);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitMessage();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    form.requestSubmit();
  });

  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !isOpen) return;
    openPanel(false);
    toggleButton.focus();
  });

  panel.setAttribute('aria-hidden', 'true');
  setConnectionState('idle', '等待连接 localhost:11434');
})();