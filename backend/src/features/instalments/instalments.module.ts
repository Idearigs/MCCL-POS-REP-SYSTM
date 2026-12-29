import { Module } from '@nestjs/common';
import { InstalmentsController } from './instalments.controller';
import { InstalmentsService } from './instalments.service';

@Module({
  controllers: [InstalmentsController],
  providers: [InstalmentsService],
})
export class InstalmentsModule {}
