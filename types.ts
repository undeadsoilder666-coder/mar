
export interface Message {
  id: string;
  sender: 'user' | 'nida';
  text: string;
  timestamp: Date;
}

export interface AudioConfig {
  sampleRate: number;
  channels: number;
}
