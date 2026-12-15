import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrderRow, OrderEventRow, InsertEventInput } from "./types";
import type { CreatePendingOrderInput, UpdateToPaidInput } from "./repository";
import type { IOrderRepository } from "./contracts/IOrderRepository";
import { OrderRepository } from "./repository";

export class OrderRepositoryImpl implements IOrderRepository {
  async findPendingByUserAndImage(
    supabase: SupabaseClient,
    userId: string,
    imageFilename: string,
  ): Promise<{ data: OrderRow[]; error: unknown }> {
    return OrderRepository.findPendingByUserAndImage(supabase, userId, imageFilename);
  }

  async cancelPendingByIds(
    supabase: SupabaseClient,
    userId: string,
    orderIds: readonly string[],
  ): Promise<{ data: OrderRow[]; error: unknown }> {
    return OrderRepository.cancelPendingByIds(supabase, userId, orderIds);
  }

  async findAllByUserAndImage(
    supabase: SupabaseClient,
    userId: string,
    imageFilename: string,
  ): Promise<{ data: OrderRow[]; error: unknown }> {
    return OrderRepository.findAllByUserAndImage(supabase, userId, imageFilename);
  }

  async findById(
    supabase: SupabaseClient,
    userId: string,
    orderId: string,
  ): Promise<{ data: OrderRow | null; error: unknown }> {
    return OrderRepository.findById(supabase, userId, orderId);
  }

  async findByRazorpayOrderId(
    supabase: SupabaseClient,
    razorpayOrderId: string,
  ): Promise<OrderRow | null> {
    return OrderRepository.findByRazorpayOrderId(supabase, razorpayOrderId);
  }

  async insertPending(
    supabase: SupabaseClient,
    input: CreatePendingOrderInput,
  ): Promise<{ data: { id: string } | null; error: unknown }> {
    return OrderRepository.insertPending(supabase, input);
  }

  async updateToPaid(
    supabase: SupabaseClient,
    input: UpdateToPaidInput,
  ): Promise<{ data: OrderRow | null; error: unknown; raceRecovered?: boolean }> {
    return OrderRepository.updateToPaid(supabase, input);
  }

  async insertEvent(
    supabase: SupabaseClient,
    input: InsertEventInput,
  ): Promise<{ data: OrderEventRow | null; error: unknown }> {
    return OrderRepository.insertEvent(supabase, input);
  }

  async findEventsByOrderId(
    supabase: SupabaseClient,
    orderId: string,
  ): Promise<{ data: OrderEventRow[]; error: unknown }> {
    return OrderRepository.findEventsByOrderId(supabase, orderId);
  }

  async findEventByMetadataKey(
    supabase: SupabaseClient,
    key: string,
    value: string,
  ): Promise<OrderEventRow | null> {
    return OrderRepository.findEventByMetadataKey(supabase, key, value);
  }

  async updateToCancelled(
    supabase: SupabaseClient,
    orderId: string,
  ): Promise<{ data: OrderRow | null; error: unknown }> {
    return OrderRepository.updateToCancelled(supabase, orderId);
  }

  async updateToRefunded(
    supabase: SupabaseClient,
    orderId: string,
  ): Promise<{ data: OrderRow | null; error: unknown }> {
    return OrderRepository.updateToRefunded(supabase, orderId);
  }
}
