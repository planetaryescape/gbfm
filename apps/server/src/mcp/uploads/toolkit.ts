import { Effect } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import {
  AbortedMultipartUploadResult,
  AbortMultipartUploadInput,
  CompletedMultipartUploadResult,
  CompleteMultipartUploadInput,
  InitMultipartUploadInput,
  InitMultipartUploadResult,
  MultipartStatusInput,
  MultipartUploadStatusResult,
  PreparedImageUploadResult,
  PresignImageUploadInput,
  PresignedPartResult,
  PresignMultipartPartInput,
} from './contracts'
import { UploadsMcpService } from './service'

export const UploadsToolkit = Toolkit.make(
  Tool.make('prepare_image_upload', {
    description:
      'Prepare a private, create-only image PUT under your own account. Requires assets:upload and a creator-class account. Supply fileName, image MIME type and exact byte size up to 10 MiB. PUT raw bytes directly to uploadUrl within five minutes; never send binary bytes through MCP. The server validates the image path, ownership prefix and size, and records the pending upload asset for cleanup. Returns the private publicUrl and key; use a separate authorized content/profile tool to attach or publish it. Retries create a new upload; never accepts another account key.',
    parameters: PresignImageUploadInput,
    success: PreparedImageUploadResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('init_audio_multipart_upload', {
    description:
      'Start a private, owned multipart audio upload, maximum 200 MiB. Requires assets:upload and a creator-class account. Supply audio MIME type, filename, fileType audio and exact total byte size. Returns an owned key, uploadId and 8 MiB chunkSize; upload raw parts directly to presigned part URLs, never through MCP. Validates path, size and records a pending upload asset for cleanup. Retries create a new multipart upload; complete or abort the returned uploadId.',
    parameters: InitMultipartUploadInput,
    success: InitMultipartUploadResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('presign_multipart_part', {
    description:
      'Mint a short-lived URL for one part of your own active multipart upload. Requires assets:upload. The key must be owned by the authenticated account and encode the expected total size; partNumber must fit that size and 8 MiB chunking. PUT raw part bytes directly to the returned URL within 15 minutes, then complete with the same key, uploadId, part numbers and ETags. Never accepts another owner key or arbitrary part sizes.',
    parameters: PresignMultipartPartInput,
    success: PresignedPartResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('complete_multipart_upload', {
    description:
      'Complete your owned multipart audio upload after uploading all parts. Requires assets:upload. Key must be owned and encode the expected size. Verifies every part count, contiguous numbering, exact expected sizes and submitted ETags against object storage; rejects missing, extra or mismatched parts. If the exact completed object already exists it returns the same owned URL without overwriting bytes. Marks the upload asset uploaded for lifecycle tracking. Never publishes or attaches content; use an authorized content tool afterward.',
    parameters: CompleteMultipartUploadInput,
    success: CompletedMultipartUploadResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('abort_multipart_upload', {
    description:
      'Abort your own incomplete multipart audio upload. Requires assets:upload. The key must be owned by the authenticated account and encode the expected total size; stale, foreign or malformed keys are rejected. Aborts only the matching object-storage multipart upload and does not publish, delete completed objects or change content records. Retry only after inspecting upload status if the outcome is uncertain.',
    parameters: AbortMultipartUploadInput,
    success: AbortedMultipartUploadResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_multipart_upload_status', {
    description:
      'Read the uploaded part list and ETags for your own multipart audio upload. Requires assets:upload. The key must be owned and encode the expected size; never exposes another owner upload or arbitrary objects. Read only against storage metadata, safe to retry, and does not complete or abort the upload.',
    parameters: MultipartStatusInput,
    success: MultipartUploadStatusResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['assets:upload'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const UploadsToolHandlersLayer = UploadsToolkit.toLayer(
  Effect.map(UploadsMcpService, (service) => ({
    prepare_image_upload: service.prepareImageUpload,
    init_audio_multipart_upload: service.initMultipartUpload,
    presign_multipart_part: service.presignMultipartPart,
    complete_multipart_upload: service.completeMultipartUpload,
    abort_multipart_upload: service.abortMultipartUpload,
    get_multipart_upload_status: service.getMultipartUploadStatus,
  })),
)
