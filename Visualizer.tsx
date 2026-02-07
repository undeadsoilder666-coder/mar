
import React, { useEffect, useRef } from 'react';

interface VisualizerProps {
  isActive: boolean;
  isMultiColor?: boolean;
}

const Visualizer: React.FC<VisualizerProps> = ({ isActive, isMultiColor = false }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationId: number;
    const bars = 25;
    const heights = new Array(bars).fill(2);
    
    // Vibrant colors for multi-color mode
    const colors = [
      '#f43f5e', '#ec4899', '#d946ef', '#a855f7', 
      '#8b5cf6', '#6366f1', '#3b82f6', '#0ea5e9'
    ];

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const barWidth = (canvas.width / bars) * 0.8;
      const spacing = (canvas.width / bars) * 0.2;

      for (let i = 0; i < bars; i++) {
        if (isActive) {
          // Create a more natural wavy motion
          const target = Math.random() * canvas.height * 0.9;
          heights[i] += (target - heights[i]) * 0.3;
        } else {
          heights[i] += (2 - heights[i]) * 0.2;
        }

        if (isMultiColor) {
          ctx.fillStyle = colors[i % colors.length];
        } else {
          ctx.fillStyle = '#f43f5e';
        }

        const h = Math.max(2, heights[i]);
        const x = i * (barWidth + spacing);
        const y = (canvas.height - h) / 2;
        
        ctx.beginPath();
        // Rounded bars
        const radius = barWidth / 2;
        ctx.roundRect(x, y, barWidth, h, radius);
        ctx.fill();
      }

      animationId = requestAnimationFrame(render);
    };

    render();
    return () => cancelAnimationFrame(animationId);
  }, [isActive, isMultiColor]);

  return (
    <canvas 
      ref={canvasRef} 
      width={400} 
      height={80} 
      className="w-full h-20 opacity-90 transition-opacity duration-500"
    />
  );
};

export default Visualizer;
