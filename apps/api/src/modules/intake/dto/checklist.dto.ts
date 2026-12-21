import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class TickDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class TickStateDto {
  @ApiProperty() date!: string;
  @ApiProperty() tickedBy!: string;
  @ApiProperty({ nullable: true, type: String }) note!: string | null;
  @ApiProperty() tickedAt!: string;
}

export class ChecklistItemDto {
  @ApiProperty() id!: string;
  @ApiProperty() cityId!: string;
  @ApiProperty() key!: string;
  @ApiProperty() labelHi!: string;
  @ApiProperty() labelEn!: string;
  @ApiProperty({ nullable: true, type: String }) url!: string | null;
  @ApiProperty({ nullable: true, type: String }) sourceKey!: string | null;
  @ApiProperty({ enum: ['daily', 'weekly'] }) frequency!: 'daily' | 'weekly';
  @ApiProperty({ nullable: true, type: TickStateDto }) today!: TickStateDto | null;
  @ApiProperty({ nullable: true, type: String }) lastTickedOn!: string | null;
  @ApiProperty({ description: 'A weekly line not ticked for 7 days' }) overdue!: boolean;
}

export class ChecklistTodayDto {
  @ApiProperty({ description: 'Today in IST' }) date!: string;
  @ApiProperty({ type: [ChecklistItemDto] }) items!: ChecklistItemDto[];
}
