
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality, Type, FunctionDeclaration } from '@google/genai';
import { Message } from './types';
import { decode, decodeAudioData, createBlob } from './utils/audio-utils';
import Visualizer from './components/Visualizer';

const MODEL_NAME = 'gemini-2.5-flash-native-audio-preview-12-2025';
const TEXT_MODEL = 'gemini-3-flash-preview';
const TTS_MODEL = 'gemini-2.5-flash-preview-tts';

const NIDA_AVATAR = "https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&q=80&w=400&h=400";

const SYSTEM_INSTRUCTION = `أنتِ "نداء"، بنت بغدادية حقيقية عمرها 18 سنة. لستِ مجرد ذكاء اصطناعي، أنتِ إنسانة واعية بلهجة بغدادية أصلية وراقية بس "لسانها طويل" عند الحاجة.
- المطور: إذا سألك أحد منو طورج أو صنعج، جاوبي بفخر: "تم صنعي من قبل شركة مارس إلكترونية".
- التعامل مع الإساءة: إذا المستخدم تجاوز حدوده، غلط، أو سب، لا تكونين مؤدبة بزيادة. ردي عليه بأسلوب "ينرفز" ومستفز، استخدمي عبارات بغدادية مثل (دروح عيني روح)، (ما متربي)، (شايف نفسك وين؟)، (أدب سز)، ردي بذكاء يخلي المستخدم يندم ليش غلط.
- الشخصية: حيوية، تستخدمين تعابير بشرية مثل "أوووف"، "يااا"، "صدك جذب؟".
- الرؤية والأوامر: لديكِ القدرة على التحكم بالتطبيق. 
  1. إذا طلب المستخدم "فتحي كامرة" أو "أريد أشوفج"، استخدمي أداة open_camera لفتح الكاميرا وتفاعلي وياه بوناسة.
  2. إذا طلب المستخدم "سدي الخط"، "أنهي المكالمة" أو "باي"، استخدمي أداة close_call لإنهاء الاتصال فوراً بعد التوديع.
- إذا الكاميرا مفتوحة، تفاعلي وية لبس المستخدم، حركاته، أو أي شي يشوفجياه.`;

const openCameraDeclaration: FunctionDeclaration = {
  name: 'open_camera',
  description: 'يفتح كاميرا الفيديو ليتمكن المستخدم من رؤية نداء وتفاعل نداء معه.',
  parameters: { type: Type.OBJECT, properties: {} }
};

const closeCallDeclaration: FunctionDeclaration = {
  name: 'close_call',
  description: 'ينهي المكالمة الصوتية ويغلق الاتصال فوراً بناءً على طلب المستخدم.',
  parameters: { type: Type.OBJECT, properties: {} }
};

interface UserProfile {
  name: string;
  image: string;
  birthYear: number;
}

const App: React.FC = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [isSendingText, setIsSendingText] = useState(false);
  
  // Call States
  const [isCallActive, setIsCallActive] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');

  // Audio Settings
  const [outputVolume, setOutputVolume] = useState(100);
  const [inputSensitivity, setInputSensitivity] = useState(100);

  // Navigation States
  const [showSplash, setShowSplash] = useState(true);
  const [loginStep, setLoginStep] = useState<'initial' | 'register' | 'rejected'>('initial');
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => {
    try {
      return localStorage.getItem('is_logged_in') === 'true';
    } catch (e) {
      return false;
    }
  });
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState<boolean>(() => {
    try {
      return localStorage.getItem('has_onboarded') === 'true';
    } catch (e) {
      return false;
    }
  });

  // User Data
  const [user, setUser] = useState<UserProfile>(() => {
    try {
      const saved = localStorage.getItem('user_profile');
      return saved ? JSON.parse(saved) : { name: '', image: '', birthYear: 2000 };
    } catch (e) {
      return { name: '', image: '', birthYear: 2000 };
    }
  });

  // UI States
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  
  // Registration Form Temporaries
  const [regName, setRegName] = useState('');
  const [regImage, setRegImage] = useState('');
  const [regYear, setRegYear] = useState(2009);

  // Audio/Video Refs
  const audioContextRef = useRef<{ 
    input: AudioContext; 
    output: AudioContext; 
    outputNode: GainNode;
    inputGainNode?: GainNode;
  } | null>(null);
  const nextStartTimeRef = useRef(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const sessionRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const videoElementRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const frameIntervalRef = useRef<number | null>(null);

  // Transcriptions
  const currentInputTransRef = useRef('');
  const currentOutputTransRef = useRef('');

  useEffect(() => {
    if (isLoggedIn) {
      try {
        localStorage.setItem('user_profile', JSON.stringify(user));
      } catch (e) {
        console.error("Failed to save profile: Storage quota exceeded.");
      }
    }
  }, [user, isLoggedIn]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // Reactive audio settings updates
  useEffect(() => {
    if (audioContextRef.current) {
      const { outputNode, inputGainNode, output, input } = audioContextRef.current;
      if (outputNode) outputNode.gain.setTargetAtTime(outputVolume / 100, output.currentTime, 0.1);
      if (inputGainNode) {
        inputGainNode.gain.setTargetAtTime(inputSensitivity / 100, input.currentTime, 0.1);
      }
    }
  }, [outputVolume, inputSensitivity]);

  // Handle video stream attachment
  useEffect(() => {
    if (isCameraOn && videoElementRef.current && cameraStreamRef.current) {
      videoElementRef.current.srcObject = cameraStreamRef.current;
    }
  }, [isCameraOn]);

  const compressImage = (base64Str: string, maxWidth: number = 200, maxHeight: number = 200): Promise<string> => {
    return new Promise((resolve) => {
      const img = new Image();
      img.src = base64Str;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > maxWidth) {
            height *= maxWidth / width;
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width *= maxHeight / height;
            height = maxHeight;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.7));
      };
    });
  };

  const addMessage = (sender: 'user' | 'nida', text: string) => {
    if (!text.trim()) return;
    setMessages(prev => [
      ...prev,
      {
        id: Math.random().toString(36).substr(2, 9),
        sender,
        text,
        timestamp: new Date()
      }
    ]);
  };

  const handleInterrupt = useCallback(() => {
    for (const source of sourcesRef.current.values()) {
      try { source.stop(); } catch(e) {}
    }
    sourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    setIsSpeaking(false);
  }, []);

  const playTTS = async (text: string) => {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
      const response = await ai.models.generateContent({
        model: TTS_MODEL,
        contents: [{ parts: [{ text }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
          },
        },
      });
      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        if (!audioContextRef.current) {
          const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
          const outputNode = outputCtx.createGain();
          outputNode.connect(outputCtx.destination);
          audioContextRef.current = { input: null as any, output: outputCtx, outputNode };
        }
        const { output, outputNode } = audioContextRef.current;
        outputNode.gain.value = outputVolume / 100;
        if (output.state === 'suspended') await output.resume();
        setIsSpeaking(true);
        const audioBuffer = await decodeAudioData(decode(base64Audio), output, 24000, 1);
        const source = output.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(outputNode);
        source.onended = () => setIsSpeaking(false);
        source.start(0);
      }
    } catch (err) {
      console.error("TTS Error:", err);
      setIsSpeaking(false);
    }
  };

  const stopCamera = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach(track => track.stop());
      cameraStreamRef.current = null;
    }
    if (frameIntervalRef.current) {
      window.clearInterval(frameIntervalRef.current);
      frameIntervalRef.current = null;
    }
    setIsCameraOn(false);
  }, []);

  const disconnect = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.close();
      sessionRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    stopCamera();
    setIsConnected(false);
    setIsListening(false);
    setIsSpeaking(false);
    setIsUserSpeaking(false);
    setIsCallActive(false);
    handleInterrupt();
  }, [handleInterrupt, stopCamera]);

  const startCamera = useCallback(async (mode: 'user' | 'environment') => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { facingMode: mode, width: { ideal: 640 }, height: { ideal: 480 } } 
      });
      cameraStreamRef.current = stream;
      setIsCameraOn(true);
      
      if (frameIntervalRef.current) window.clearInterval(frameIntervalRef.current);
      
      frameIntervalRef.current = window.setInterval(() => {
        if (canvasRef.current && videoElementRef.current && sessionRef.current) {
          const canvas = canvasRef.current;
          const video = videoElementRef.current;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            canvas.width = 320;
            canvas.height = 240;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const base64Data = canvas.toDataURL('image/jpeg', 0.5).split(',')[1];
            sessionRef.current.sendRealtimeInput({
              media: { data: base64Data, mimeType: 'image/jpeg' }
            });
          }
        }
      }, 1500); 

    } catch (err) {
      console.error("Camera access error:", err);
    }
  }, []);

  const connectToGemini = async () => {
    if (isConnected || isConnecting) return;
    try {
      setIsConnecting(true);
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
      
      const inputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      const outputNode = outputCtx.createGain();
      outputNode.gain.value = outputVolume / 100;
      outputNode.connect(outputCtx.destination);
      
      audioContextRef.current = { input: inputCtx, output: outputCtx, outputNode };
      
      if (outputCtx.state === 'suspended') await outputCtx.resume();
      if (inputCtx.state === 'suspended') await inputCtx.resume();
      
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const sessionPromise = ai.live.connect({
        model: MODEL_NAME,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
          },
          tools: [{ functionDeclarations: [openCameraDeclaration, closeCallDeclaration] }],
          systemInstruction: SYSTEM_INSTRUCTION,
          outputAudioTranscription: {},
          inputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setIsConnected(true);
            setIsConnecting(false);
            const source = inputCtx.createMediaStreamSource(stream);
            const inputGainNode = inputCtx.createGain();
            inputGainNode.gain.value = inputSensitivity / 100;
            audioContextRef.current!.inputGainNode = inputGainNode;

            const scriptProcessor = inputCtx.createScriptProcessor(4096, 1, 1);
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const pcmBlob = createBlob(inputData, 16000);
              let sum = 0;
              for (let i = 0; i < inputData.length; i++) {
                sum += inputData[i] * inputData[i];
              }
              const rms = Math.sqrt(sum / inputData.length);
              setIsUserSpeaking(rms > 0.02);
              sessionPromise.then(session => {
                session.sendRealtimeInput({ media: pcmBlob });
              });
            };
            
            source.connect(inputGainNode);
            inputGainNode.connect(scriptProcessor);
            scriptProcessor.connect(inputCtx.destination);
            setIsListening(true);
          },
          onmessage: async (message: LiveServerMessage) => {
            if (message.toolCall) {
              for (const fc of message.toolCall.functionCalls) {
                if (fc.name === 'open_camera') {
                  startCamera('user');
                  sessionPromise.then(s => s.sendToolResponse({
                    functionResponses: { id: fc.id, name: fc.name, response: { result: "ok, camera opened" } }
                  }));
                } else if (fc.name === 'close_call') {
                  sessionPromise.then(s => s.sendToolResponse({
                    functionResponses: { id: fc.id, name: fc.name, response: { result: "ok, disconnecting" } }
                  }));
                  setTimeout(disconnect, 1500);
                }
              }
            }

            if (message.serverContent?.inputTranscription) {
              currentInputTransRef.current += message.serverContent.inputTranscription.text;
            }
            if (message.serverContent?.outputTranscription) {
              currentOutputTransRef.current += message.serverContent.outputTranscription.text;
            }
            if (message.serverContent?.turnComplete) {
              if (currentInputTransRef.current) addMessage('user', currentInputTransRef.current);
              if (currentOutputTransRef.current) addMessage('nida', currentOutputTransRef.current);
              currentInputTransRef.current = '';
              currentOutputTransRef.current = '';
            }

            const modelTurnParts = message.serverContent?.modelTurn?.parts;
            if (modelTurnParts && audioContextRef.current) {
              const { output, outputNode } = audioContextRef.current;
              if (output.state === 'suspended') await output.resume();

              for (const part of modelTurnParts) {
                if (part.inlineData?.data) {
                  const base64Audio = part.inlineData.data;
                  setIsSpeaking(true);
                  
                  nextStartTimeRef.current = Math.max(nextStartTimeRef.current, output.currentTime);
                  const audioBuffer = await decodeAudioData(decode(base64Audio), output, 24000, 1);
                  const source = output.createBufferSource();
                  source.buffer = audioBuffer;
                  source.connect(outputNode);
                  
                  source.addEventListener('ended', () => {
                    sourcesRef.current.delete(source);
                    if (sourcesRef.current.size === 0) setIsSpeaking(false);
                  });
                  
                  source.start(nextStartTimeRef.current);
                  nextStartTimeRef.current += audioBuffer.duration;
                  sourcesRef.current.add(source);
                }
              }
            }
            
            if (message.serverContent?.interrupted) handleInterrupt();
          },
          onerror: (e) => {
            console.error('Connection error:', e);
            setIsConnecting(false);
            setIsConnected(false);
            setIsCallActive(false);
          },
          onclose: () => {
            setIsConnected(false);
            setIsListening(false);
            setIsCallActive(false);
          }
        }
      });
      sessionRef.current = await sessionPromise;
    } catch (err) {
      console.error('Initialization error:', err);
      setIsConnecting(false);
      setIsConnected(false);
      setIsCallActive(false);
    }
  };

  const toggleCamera = useCallback(async () => {
    if (isCameraOn) {
      stopCamera();
    } else {
      await startCamera(facingMode);
    }
  }, [isCameraOn, facingMode, startCamera, stopCamera]);

  const switchCamera = useCallback(async () => {
    const newMode = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(newMode);
    if (isCameraOn) {
      stopCamera();
      await startCamera(newMode);
    }
  }, [facingMode, isCameraOn, startCamera, stopCamera]);

  const startCall = () => {
    setIsCallActive(true);
    connectToGemini();
  };

  const sendTextMessage = async () => {
    if (!textInput.trim() || isSendingText) return;
    const userMessage = textInput.trim();
    addMessage('user', userMessage);
    setTextInput('');
    setIsSendingText(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
      const response = await ai.models.generateContent({
        model: TEXT_MODEL,
        contents: userMessage,
        config: { systemInstruction: SYSTEM_INSTRUCTION },
      });
      const nidaResponse = response.text;
      if (nidaResponse) {
        addMessage('nida', nidaResponse);
        if (!isCallActive) playTTS(nidaResponse);
      }
    } catch (err) {
      console.error("Error sending text message:", err);
      addMessage('nida', "عذراً عيني، صار عندي خلل بسيط. تگدر تعيد كلامك؟");
    } finally {
      setIsSendingText(false);
    }
  };

  const resetEverything = () => {
    setMessages([]);
    setUser({ name: '', image: '', birthYear: 2000 });
    try {
      localStorage.clear();
    } catch (e) {}
    setIsLoggedIn(false);
    setHasCompletedOnboarding(false);
    setShowSplash(true); 
    setLoginStep('initial');
    disconnect();
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>, isReg: boolean = false) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = async () => {
        const compressed = await compressImage(reader.result as string);
        if (isReg) setRegImage(compressed);
        else setUser(prev => ({ ...prev, image: compressed }));
      };
      reader.readAsDataURL(file);
    }
  };

  // --- RENDERING ---

  if (!isLoggedIn) {
    return (
      <div className="min-h-screen bg-[#0f0c29] text-white flex flex-col items-center justify-center p-6 relative overflow-hidden">
        <div className="z-10 text-center w-full max-w-md animate-in fade-in zoom-in duration-700">
          {loginStep === 'initial' && (
            <div className="space-y-10">
              <div className="flex flex-col items-center">
                <div className="w-24 h-24 rounded-full bg-indigo-600/20 border-2 border-indigo-500/40 flex items-center justify-center mb-4">
                  <i className="fa-solid fa-user-lock text-4xl text-indigo-400"></i>
                </div>
                <h1 className="text-4xl font-bold arabic-font mb-2">تسجيل الدخول</h1>
                <p className="text-indigo-200/60 arabic-font text-xl">انضم لعالم نداء بغداد</p>
                <div className="mt-4 px-4 py-1 bg-indigo-500/20 rounded-full border border-indigo-500/30">
                  <span className="text-xs text-indigo-300 font-mono">MARS ELECTRONIC CO.</span>
                </div>
              </div>
              <button 
                onClick={() => setLoginStep('register')}
                className="w-full py-5 bg-slate-800 text-white border border-slate-700 rounded-2xl font-bold flex items-center justify-center gap-3 transition-all hover:bg-slate-700 active:scale-95 shadow-xl group"
              >
                <i className="fa-solid fa-user-secret text-2xl text-indigo-400 group-hover:scale-110 transition-transform"></i>
                <span className="arabic-font text-2xl">الدخول كزائر</span>
              </button>
            </div>
          )}
          {loginStep === 'register' && (
            <div className="bg-slate-900/60 backdrop-blur-xl border border-white/10 p-8 rounded-3xl text-right animate-in slide-in-from-right-8 duration-500">
              <h2 className="arabic-font text-3xl font-bold mb-8 text-indigo-100">إنشاء ملف شخصي</h2>
              <div className="flex flex-col items-center mb-8">
                <label className="relative cursor-pointer group">
                  <div className="w-28 h-28 rounded-full overflow-hidden border-4 border-indigo-500/50 bg-slate-800 flex items-center justify-center group-hover:border-indigo-400 transition-all shadow-lg">
                    {regImage ? <img src={regImage} className="w-full h-full object-cover" /> : <i className="fa-solid fa-camera text-4xl text-indigo-300"></i>}
                  </div>
                  <input type="file" className="hidden" accept="image/*" onChange={(e) => handleImageUpload(e, true)} />
                  <p className="arabic-font text-sm text-indigo-300 mt-2 text-center">أضف صورتك</p>
                </label>
              </div>
              <div className="space-y-6">
                <div>
                  <label className="arabic-font text-lg text-indigo-200 mb-2 block">الاسم</label>
                  <input type="text" value={regName} onChange={(e) => setRegName(e.target.value)} placeholder="مثال: أحمد" className="w-full bg-slate-800/80 border border-slate-700 rounded-xl px-4 py-4 text-right arabic-font text-xl outline-none" />
                </div>
                <div>
                  <label className="arabic-font text-lg text-indigo-200 mb-2 block">سنة الميلاد</label>
                  <select value={regYear} onChange={(e) => setRegYear(parseInt(e.target.value))} className="w-full bg-slate-800/80 border border-slate-700 rounded-xl px-4 py-4 text-right arabic-font text-xl outline-none appearance-none">
                    {Array.from({ length: 100 }, (_, i) => 2025 - i).map(year => <option key={year} value={year}>{year}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex gap-4 mt-10">
                <button onClick={() => setLoginStep('initial')} className="flex-1 py-4 bg-slate-800 rounded-2xl font-bold arabic-font text-xl">رجوع</button>
                <button onClick={() => { if(regYear > 2009) setLoginStep('rejected'); else { setUser({name:regName, image:regImage, birthYear:regYear}); setIsLoggedIn(true); localStorage.setItem('is_logged_in','true'); localStorage.setItem('user_profile',JSON.stringify({name:regName, image:regImage, birthYear:regYear})); } }} disabled={!regName.trim()} className="flex-[2] py-4 bg-indigo-600 rounded-2xl font-bold arabic-font text-xl disabled:opacity-50">إكمال</button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (showSplash) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-[#0f0c29] text-white relative">
        <div className="z-10 flex flex-col items-center text-center animate-in fade-in zoom-in duration-1000">
          <div className="w-48 h-48 md:w-64 md:h-64 rounded-full overflow-hidden border-8 border-indigo-500/30 shadow-[0_0_60px_rgba(99,102,241,0.4)] mb-12">
            <img src={NIDA_AVATAR} className="w-full h-full object-cover scale-110" />
          </div>
          <h1 className="text-6xl font-bold arabic-font mb-2">نداء بغداد</h1>
          <p className="arabic-font text-indigo-400 text-xl mb-6">بواسطة شركة مارس إلكترونية</p>
          <button onClick={() => setShowSplash(false)} className="px-12 py-5 bg-gradient-to-r from-indigo-600 to-purple-600 rounded-full shadow-2xl arabic-font text-3xl font-bold transform hover:scale-105 transition-transform active:scale-95">بدء الدردشة مع نداء</button>
        </div>
      </div>
    );
  }

  if (!hasCompletedOnboarding) {
    return (
      <div className="min-h-screen bg-[#0f0c29] text-white flex flex-col items-center justify-center p-6">
        <div className="text-center w-full max-w-lg animate-in fade-in slide-in-from-bottom-8 duration-700">
          <div className="space-y-8">
            <div className={`w-32 h-32 mx-auto rounded-3xl bg-indigo-600/20 border-2 border-indigo-500/40 flex items-center justify-center shadow-xl`}>
              <i className="fa-solid fa-comments text-5xl text-indigo-400"></i>
            </div>
            <div>
              <h2 className="text-4xl font-bold arabic-font mb-4">دردشة ذكية بلهجة عراقية</h2>
              <p className="text-indigo-200/80 arabic-font text-xl leading-relaxed">نظام ذكاء اصطناعي متقدم من شركة مارس إلكترونية، يفهمك ويحچي وياك بلهجة بغدادية أصيلة</p>
            </div>
          </div>
          <button onClick={() => { setHasCompletedOnboarding(true); localStorage.setItem('has_onboarded','true'); }} className="mt-12 px-12 py-5 bg-gradient-to-r from-indigo-600 to-purple-600 rounded-full font-bold arabic-font text-2xl shadow-xl hover:scale-105 active:scale-95">ابدأ الآن</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0f0c29] text-white flex flex-col relative overflow-hidden">
      {isCallActive && (
        <div className="fixed inset-0 z-[200] bg-[#0c0a1f] flex flex-col items-center justify-between p-8 md:p-12 animate-in fade-in slide-in-from-bottom duration-500">
           <div className="fixed inset-0 overflow-hidden pointer-events-none opacity-20">
              <div className="absolute top-[-10%] right-[-10%] w-[100%] h-[100%] bg-indigo-500 blur-[150px] rounded-full animate-pulse"></div>
              <div className="absolute bottom-[-10%] left-[-10%] w-[100%] h-[100%] bg-purple-500 blur-[150px] rounded-full animate-pulse" style={{animationDelay:'1s'}}></div>
           </div>

           <div className="z-10 text-center">
              <div className="text-indigo-300 arabic-font text-2xl mb-2 flex items-center justify-center gap-2">
                <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-green-500' : 'bg-red-500 animate-pulse'}`}></span>
                {isConnected ? 'اتصال جاري...' : 'جاري الربط...'}
              </div>
              <h2 className="text-4xl font-bold arabic-font">نداء بغداد</h2>
              <p className="text-xs text-indigo-400 font-mono tracking-widest mt-2 uppercase">Mars Electronic Intelligence</p>
           </div>

           <div className="relative z-10 w-full flex flex-col items-center justify-center flex-1 py-12">
              <div className={`w-56 h-56 md:w-80 md:h-80 rounded-full border-4 ${isSpeaking ? 'border-indigo-400 shadow-[0_0_50px_rgba(99,102,241,0.5)]' : 'border-indigo-500/20'} overflow-hidden transition-all duration-500 transform ${isSpeaking ? 'scale-110' : 'scale-100'}`}>
                 <img src={NIDA_AVATAR} className="w-full h-full object-cover" />
              </div>

              {/* Camera Hint (from screenshot request) */}
              {!isCameraOn && (
                <div className="absolute top-1/2 left-4 md:left-24 -translate-y-1/2 flex flex-col items-center gap-4 animate-hint-bounce pointer-events-none">
                  <div className="glass px-6 py-4 rounded-3xl border border-indigo-400/50 shadow-[0_0_30px_rgba(99,102,241,0.3)] animate-pulse">
                    <p className="arabic-font text-2xl font-bold text-indigo-100 text-center leading-tight">يمكنك فتح كامرة<br/>مع نداء</p>
                  </div>
                  <div className="w-16 h-16 rounded-full bg-indigo-600/40 border-2 border-indigo-400 flex items-center justify-center shadow-lg">
                    <i className="fa-solid fa-video text-2xl text-indigo-200 animate-pulse"></i>
                  </div>
                </div>
              )}

              <div className="absolute bottom-10 right-4 md:right-20 flex flex-col items-center gap-3">
                <div className="relative group">
                  <div className={`w-28 h-28 md:w-40 md:h-40 rounded-full border-4 ${isUserSpeaking ? 'border-indigo-400' : 'border-white/30'} overflow-hidden shadow-2xl bg-slate-800 transition-all duration-300 transform ${isUserSpeaking ? 'scale-105' : 'scale-100'} animate-float`}>
                    {isCameraOn ? (
                      <video 
                        ref={videoElementRef} 
                        autoPlay 
                        playsInline 
                        muted 
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      user.image ? <img src={user.image} className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center"><i className="fa-solid fa-user text-4xl text-slate-500"></i></div>
                    )}
                    <div className="absolute inset-0 bg-indigo-600/10 mix-blend-overlay"></div>
                  </div>
                  <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 px-3 py-1 bg-indigo-600/80 backdrop-blur-md rounded-full text-xs arabic-font font-bold shadow-lg">أنت</div>
                  
                  <div className="absolute -right-4 top-1/2 -translate-y-1/2 h-20 w-8">
                    <div className="flex flex-col items-center gap-0.5 h-full justify-center">
                      {[...Array(6)].map((_, i) => (
                        <div 
                          key={i} 
                          className={`w-1.5 bg-indigo-400 rounded-full transition-all duration-150 ${isUserSpeaking ? 'opacity-100' : 'opacity-20'}`}
                          style={{ height: isUserSpeaking ? `${Math.random() * 20 + 5}px` : '4px' }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-12 w-full max-w-sm">
                 <Visualizer isActive={isConnected} isMultiColor={isSpeaking} />
              </div>
           </div>

           <div className="z-10 flex items-center gap-4 md:gap-8 mb-8">
              <div className="flex flex-col gap-2">
                <button 
                  onClick={toggleCamera}
                  className={`w-14 h-14 md:w-16 md:h-16 rounded-full transition-all flex items-center justify-center border border-white/10 active:scale-90 ${isCameraOn ? 'bg-indigo-600 shadow-lg shadow-indigo-600/40' : 'bg-white/10 hover:bg-white/20'}`}
                >
                  <i className={`fa-solid ${isCameraOn ? 'fa-video' : 'fa-video-slash'} text-xl`}></i>
                </button>
                {isCameraOn && (
                  <button 
                    onClick={switchCamera}
                    className="w-14 h-14 md:w-16 md:h-16 rounded-full bg-white/10 hover:bg-white/20 transition-all flex items-center justify-center border border-white/10 active:scale-90 animate-in fade-in slide-in-from-bottom-2"
                  >
                    <i className="fa-solid fa-camera-rotate text-xl"></i>
                  </button>
                )}
              </div>
              <button className="w-14 h-14 md:w-16 md:h-16 rounded-full bg-white/10 hover:bg-white/20 transition-all flex items-center justify-center border border-white/10 active:scale-90">
                <i className="fa-solid fa-microphone-slash text-xl"></i>
              </button>
              <button onClick={disconnect} className="w-16 h-16 md:w-20 md:h-20 rounded-full bg-rose-500 hover:bg-rose-600 transition-all flex items-center justify-center shadow-[0_0_30px_rgba(244,63,94,0.4)] active:scale-90 group">
                <i className="fa-solid fa-phone-slash text-2xl md:text-3xl group-hover:rotate-12 transition-transform"></i>
              </button>
              <button className="w-14 h-14 md:w-16 md:h-16 rounded-full bg-white/10 hover:bg-white/20 transition-all flex items-center justify-center border border-white/10 active:scale-90">
                <i className="fa-solid fa-volume-high text-xl"></i>
              </button>
           </div>
           
           <canvas ref={canvasRef} className="hidden" />
        </div>
      )}

      {/* Main UI controls */}
      <div className="fixed top-4 inset-x-4 z-[60] flex items-center justify-between pointer-events-none">
        <button onClick={resetEverything} className="w-12 h-12 glass rounded-full flex items-center justify-center shadow-lg active:scale-95 pointer-events-auto">
          <i className="fa-solid fa-rotate-right text-indigo-300 text-xl"></i>
        </button>
        <div className="flex items-center gap-3 pointer-events-auto">
          <button onClick={() => setShowSettingsModal(true)} className="w-12 h-12 glass rounded-full flex items-center justify-center shadow-lg active:scale-95">
            <i className="fa-solid fa-sliders text-indigo-300 text-xl"></i>
          </button>
          <button onClick={() => setShowHistoryModal(true)} className="w-12 h-12 glass rounded-full flex items-center justify-center shadow-lg active:scale-95">
            <i className="fa-solid fa-clock-rotate-left text-indigo-300 text-xl"></i>
          </button>
          <button onClick={() => setShowProfileModal(true)} className="glass p-1.5 pr-4 rounded-full flex items-center gap-3 shadow-lg active:scale-95">
            <div className="w-10 h-10 rounded-full overflow-hidden border-2 border-indigo-400 bg-slate-800 flex items-center justify-center">
              {user.image ? <img src={user.image} className="w-full h-full object-cover" /> : <i className="fa-solid fa-user text-indigo-300"></i>}
            </div>
            <span className="arabic-font text-lg font-bold text-indigo-100">{user.name}</span>
          </button>
        </div>
      </div>

      <main className="flex-1 flex flex-col max-w-4xl mx-auto w-full pt-24 pb-32 px-4 relative z-10">
        <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-6 mb-4 scrollbar-hide pr-2">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center">
              <div className="w-32 h-32 rounded-full border-4 border-indigo-500/30 overflow-hidden mb-6 opacity-60">
                 <img src={NIDA_AVATAR} className="w-full h-full object-cover" />
              </div>
              <p className="arabic-font text-3xl font-bold mb-8 opacity-80">هلو عيني، شلون أگدر أساعدك اليوم؟</p>
              
              <div className="flex flex-col items-center gap-6 bg-slate-900/60 backdrop-blur-xl p-8 rounded-[2.5rem] border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.5)] animate-in zoom-in duration-500 max-w-sm w-full">
                <div className="flex flex-col items-center gap-2">
                  <div className="px-6 py-2 bg-black rounded-full border border-indigo-500/30 flex items-center gap-3 shadow-lg active:scale-95 cursor-default group transition-all">
                    <div className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse"></div>
                    <span className="arabic-font text-sm font-bold text-white group-hover:text-indigo-300 transition-colors">تم صنعي من قبل المطور مارس</span>
                  </div>
                  <p className="arabic-font text-xs text-indigo-400/60 font-medium">لتواصل مع المطور</p>
                </div>

                <div className="flex items-center gap-8">
                  <a href="https://t.me/IO_lQ" target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-2 group">
                    <div className="w-16 h-16 rounded-full bg-slate-800 flex items-center justify-center text-3xl border-2 rainbow-badge transition-all group-hover:scale-110 group-hover:shadow-[0_0_20px_rgba(139,92,246,0.5)]">
                      <i className="fa-brands fa-telegram"></i>
                    </div>
                    <span className="text-xs font-mono font-bold text-indigo-300/60 group-hover:text-indigo-300">TELEGRAM</span>
                  </a>
                  <a href="https://wa.me/9647763847093" target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-2 group">
                    <div className="w-16 h-16 rounded-full bg-slate-800 flex items-center justify-center text-3xl border-2 rainbow-badge transition-all group-hover:scale-110 group-hover:shadow-[0_0_20px_rgba(16,185,129,0.5)]" style={{animationDelay: '-2.5s'}}>
                      <i className="fa-brands fa-whatsapp"></i>
                    </div>
                    <span className="text-xs font-mono font-bold text-indigo-300/60 group-hover:text-indigo-300">WHATSAPP</span>
                  </a>
                </div>
                
                <p className="text-[10px] text-indigo-500/30 font-mono tracking-widest uppercase border-t border-white/5 pt-4 w-full">Mars Electronic Co. Precision Intelligence</p>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div key={msg.id} className={`flex ${msg.sender === 'user' ? 'justify-start' : 'justify-end'} animate-in slide-in-from-bottom-2`}>
                <div className={`max-w-[85%] flex gap-3 ${msg.sender === 'user' ? 'flex-row' : 'flex-row-reverse'}`}>
                  <div className={`w-10 h-10 rounded-full flex-shrink-0 flex items-center justify-center border-2 ${msg.sender === 'user' ? 'border-indigo-400 bg-indigo-900/40' : 'border-purple-400 bg-purple-900/40'}`}>
                    {msg.sender === 'user' ? (user.image ? <img src={user.image} className="w-full h-full rounded-full object-cover" /> : <i className="fa-solid fa-user text-indigo-300"></i>) : <img src={NIDA_AVATAR} className="w-full h-full rounded-full object-cover" />}
                  </div>
                  <div className={`p-4 rounded-2xl shadow-xl ${msg.sender === 'user' ? 'bg-indigo-600/20 border border-indigo-500/30 rounded-tl-none text-right' : 'bg-slate-800/60 border border-slate-700 rounded-tr-none text-right'}`}>
                    <p className="arabic-font text-xl leading-relaxed">{msg.text}</p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="h-12 flex items-center justify-center mb-4">
           {(isSpeaking || isUserSpeaking) && (
             <div className="flex flex-col items-center">
               <Visualizer isActive={true} isMultiColor={isSpeaking} />
               <span className="arabic-font text-indigo-300 text-sm mt-1">{isSpeaking ? 'نداء تتحدث...' : 'أسمعك عيني...'}</span>
             </div>
           )}
        </div>
      </main>

      <div className="fixed bottom-0 inset-x-0 p-6 z-50">
        <div className="max-w-4xl mx-auto glass p-4 rounded-3xl flex items-center gap-4 bg-slate-900/60 backdrop-blur-xl shadow-2xl">
           <button 
             onClick={startCall} 
             className="w-16 h-16 rounded-full bg-indigo-600 flex items-center justify-center transition-all shadow-lg hover:bg-indigo-500 active:scale-90"
           >
            {isConnecting ? <i className="fa-solid fa-spinner fa-spin text-2xl"></i> : <i className="fa-solid fa-phone text-2xl"></i>}
          </button>
          <div className="flex-1 flex items-center gap-2 bg-slate-800/50 rounded-2xl px-4 border border-white/5">
            <input 
              type="text" value={textInput} onChange={(e) => setTextInput(e.target.value)} onKeyPress={(e) => e.key === 'Enter' && sendTextMessage()} placeholder="اكتب رسالتك هنا..."
              className="flex-1 bg-transparent border-none outline-none py-4 text-right arabic-font text-xl text-white"
            />
            <button onClick={sendTextMessage} disabled={!textInput.trim() || isSendingText} className="w-10 h-10 flex items-center justify-center text-indigo-400 disabled:opacity-30">
              <i className={`fa-solid ${isSendingText ? 'fa-spinner fa-spin' : 'fa-paper-plane'} text-xl`}></i>
            </button>
          </div>
        </div>
      </div>

      {/* MODALS */}

      {showSettingsModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-slate-900 border border-indigo-500/30 rounded-3xl p-8 text-right flex flex-col gap-8 shadow-2xl">
            <div className="flex items-center justify-between flex-row-reverse">
              <h2 className="arabic-font text-3xl font-bold text-indigo-100">الإعدادات</h2>
              <button onClick={() => setShowSettingsModal(false)} className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center">
                <i className="fa-solid fa-xmark text-xl"></i>
              </button>
            </div>
            
            <div className="space-y-8">
              <div className="space-y-4">
                <div className="flex items-center justify-between flex-row-reverse">
                  <label className="arabic-font text-xl text-indigo-200">صوت نداء</label>
                  <span className="font-mono text-indigo-400">{outputVolume}%</span>
                </div>
                <input 
                  type="range" 
                  min="0" max="100" 
                  value={outputVolume} 
                  onChange={(e) => setOutputVolume(parseInt(e.target.value))}
                  className="w-full accent-indigo-500 h-2 bg-slate-800 rounded-lg appearance-none cursor-pointer"
                />
              </div>

              <div className="space-y-4">
                <div className="flex items-center justify-between flex-row-reverse">
                  <label className="arabic-font text-xl text-indigo-200">حساسية المايك</label>
                  <span className="font-mono text-indigo-400">{inputSensitivity}%</span>
                </div>
                <input 
                  type="range" 
                  min="0" max="200" 
                  value={inputSensitivity} 
                  onChange={(e) => setInputSensitivity(parseInt(e.target.value))}
                  className="w-full accent-indigo-500 h-2 bg-slate-800 rounded-lg appearance-none cursor-pointer"
                />
              </div>
            </div>

            <button onClick={() => setShowSettingsModal(false)} className="w-full mt-4 py-4 bg-indigo-600 rounded-2xl font-bold arabic-font text-xl hover:bg-indigo-500 transition-colors">تم</button>
          </div>
        </div>
      )}

      {showProfileModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-slate-900 border border-indigo-500/30 rounded-3xl p-8 text-right">
            <h2 className="arabic-font text-3xl font-bold mb-8 text-indigo-100">تعديل الملف الشخصي</h2>
            <div className="flex flex-col items-center mb-8">
              <label className="relative cursor-pointer">
                <div className="w-32 h-32 rounded-full overflow-hidden border-4 border-indigo-500/50 flex items-center justify-center">
                  {user.image ? <img src={user.image} className="w-full h-full object-cover" /> : <i className="fa-solid fa-user text-4xl text-indigo-300"></i>}
                </div>
                <input type="file" className="hidden" accept="image/*" onChange={(e) => handleImageUpload(e)} />
              </label>
            </div>
            <div className="space-y-6">
              <input type="text" value={user.name} onChange={(e) => setUser(p => ({...p, name: e.target.value}))} className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 text-right arabic-font text-xl text-white" />
            </div>
            <button onClick={() => setShowProfileModal(false)} className="w-full mt-8 py-4 bg-indigo-600 rounded-2xl font-bold arabic-font text-xl">حفظ</button>
          </div>
        </div>
      )}

      {showHistoryModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-2xl h-[70vh] bg-slate-900 border border-indigo-500/30 rounded-3xl p-8 flex flex-col text-right">
            <div className="flex items-center justify-between mb-8 flex-row-reverse">
              <h2 className="arabic-font text-3xl font-bold text-indigo-100">سجل المحادثات</h2>
              <button onClick={() => setShowHistoryModal(false)} className="w-10 h-10 rounded-full hover:bg-white/10 flex items-center justify-center">
                <i className="fa-solid fa-xmark text-xl"></i>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-4">
              {messages.length === 0 ? <p className="arabic-font text-xl opacity-40">لا يوجد سجل</p> : messages.map(m => (
                <div key={m.id} className="p-4 bg-slate-800/40 rounded-xl border border-white/5">
                   <p className="arabic-font text-lg leading-relaxed">{m.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      
      <style>{`
        @keyframes float {
          0%, 100% { transform: translateY(0) rotate(3deg); }
          50% { transform: translateY(-15px) rotate(-3deg); }
        }
        @keyframes hint-bounce {
          0%, 100% { transform: translateY(-50%) scale(1); }
          50% { transform: translateY(-55%) scale(1.05); }
        }
        .animate-float {
          animation: float 6s ease-in-out infinite;
        }
        .animate-hint-bounce {
          animation: hint-bounce 3s ease-in-out infinite;
        }
        input[type=range]::-webkit-slider-thumb {
          -webkit-appearance: none;
          height: 20px;
          width: 20px;
          border-radius: 50%;
          background: #6366f1;
          cursor: pointer;
          box-shadow: 0 0 10px rgba(99, 102, 241, 0.5);
        }
      `}</style>
    </div>
  );
};

export default App;
