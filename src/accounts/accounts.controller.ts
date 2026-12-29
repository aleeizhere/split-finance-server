import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { AccountsService } from './accounts.service';
import { CreateAccountDto } from './dto/create-account.dto';
import { ListAccountsDto } from './dto/list-accounts.dto';
import { MergeAccountDto } from './dto/merge-account.dto';
import { RenameAccountDto } from './dto/rename-account.dto';
import { Request } from 'express';

@Controller('accounts')
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get()
  async findAll(
    @Query() listAccountsDto: ListAccountsDto,
    @Req() req: Request,
  ) {
    const userId = req.user!.sub;
    if (!userId) {
      throw new Error('User ID not found in request');
    }
    return await this.accountsService.findAll(userId, listAccountsDto);
  }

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

  @Patch(':id')
  async rename(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() renameAccountDto: RenameAccountDto,
    @Req() req: Request,
  ) {
    const userId = req.user!.sub;
    if (!userId) {
      throw new Error('User ID not found in request');
    }
    return await this.accountsService.rename(userId, id, renameAccountDto);
  }
}
