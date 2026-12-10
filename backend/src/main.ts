import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { json, urlencoded } from 'express';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { NestExpressApplication } from '@nestjs/platform-express';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Honour X-Forwarded-* only from a reverse proxy on this machine (nginx/ngrok),
  // so req.ip and req.protocol reflect the real client and HTTPS. Direct
  // clients cannot spoof these headers.
  app.set('trust proxy', 'loopback');

  // Use explicit socket.io adapter
  app.useWebSocketAdapter(new IoAdapter(app));

  // More permissive CORS for deployment
  app.enableCors({
    origin: true, // Reflects the origin of the request
    credentials: true,
  });

  app.useGlobalPipes(new ValidationPipe({ whitelist: true }));

  // Restore payload limits for bulk imports
  app.use(json({ limit: '50mb' }));
  app.use(urlencoded({ extended: true, limit: '50mb' }));

  await app.listen(process.env.PORT || 3001);
}
bootstrap();
