import {
  Body,
  Controller,
  Delete,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { AccountsService } from './accounts.service';
import { CreateAccountDto } from './dto/create-account.dto';
import { MergeAccountDto } from './dto/merge-account.dto';
import { Request } from 'express';

@Controller('accounts')
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}
  @Post()
  async create(
    @Body() createAccountDto: CreateAccountDto,
    @Req() req: Request,
  ) {
    const userId = req.user!.sub;
    if (!userId) {
      throw new Error('User ID not found in request');
    }
    return await this.accountsService.create(userId, createAccountDto);
  }

  @Delete()
  async delete(
    @Query('accountId', ParseUUIDPipe) accountId: string,
    @Req() req: Request,
  ) {
    const userId = req.user!.sub;
    if (!userId) {
      throw new Error('User ID not found in request');
    }
    return await this.accountsService.deactivate(userId, accountId);
  }

  @Post('merge')
  async merge(@Body() mergeAccountDto: MergeAccountDto, @Req() req: Request) {
    const userId = req.user!.sub;
    if (!userId) {
      throw new Error('User ID not found in request');
    }
    return await this.accountsService.merge(userId, mergeAccountDto);
  }
}
