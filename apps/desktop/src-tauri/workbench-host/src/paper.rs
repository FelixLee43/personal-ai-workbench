//! Render one page on a worker. The JS service supplies the exact bytes it
//! verified against the published index; no file name comes from a WebView.
use napi::{
    bindgen_prelude::{AsyncTask, Buffer},
    Env, Task,
};
use napi_derive::napi;
use windows::{
    Data::Pdf::{PdfDocument, PdfPageRenderOptions},
    Storage::Streams::{
        Buffer as WinBuffer, DataReader, DataWriter, InMemoryRandomAccessStream, InputStreamOptions,
    },
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};

pub struct PageTask {
    bytes: Vec<u8>,
    number: u32,
    pages: u32,
}
struct Runtime;
impl Drop for Runtime {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}
fn render(task: &PageTask) -> windows::core::Result<Vec<u8>> {
    unsafe {
        RoInitialize(RO_INIT_MULTITHREADED)?;
    }
    let _runtime = Runtime;
    let input = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::new()?;
    writer.WriteBytes(&task.bytes)?;
    if input.WriteAsync(&writer.DetachBuffer()?)?.join()? as usize != task.bytes.len() {
        return Err(windows::core::Error::from_hresult(windows::core::HRESULT(
            0x80004005u32 as i32,
        )));
    }
    input.Seek(0)?;
    let doc = PdfDocument::LoadFromStreamAsync(&input)?.join()?;
    if doc.PageCount()? != task.pages || task.number == 0 || task.number > task.pages {
        return Err(windows::core::Error::from_hresult(windows::core::HRESULT(
            0x80070057u32 as i32,
        )));
    }
    let page = doc.GetPage(task.number - 1)?;
    let out = InMemoryRandomAccessStream::new()?;
    let options = PdfPageRenderOptions::new()?;
    let size = page.Size()?;
    let scale = (1700.0f32 / size.Width).min(2600.0 / size.Height);
    options.SetDestinationWidth((size.Width * scale).round().max(1.) as u32)?;
    options.SetDestinationHeight((size.Height * scale).round().max(1.) as u32)?;
    page.RenderWithOptionsToStreamAsync(&out, &options)?
        .join()?;
    page.Close()?;
    out.Seek(0)?;
    let n = out.Size()? as u32;
    let buf = out
        .ReadAsync(&WinBuffer::Create(n)?, n, InputStreamOptions::None)?
        .join()?;
    let mut image = vec![0u8; n as usize];
    DataReader::FromBuffer(&buf)?.ReadBytes(&mut image)?;
    Ok(image)
}
impl Task for PageTask {
    type Output = Vec<u8>;
    type JsValue = Buffer;
    fn compute(&mut self) -> napi::Result<Self::Output> {
        render(self).map_err(|e| napi::Error::from_reason(format!("PDF 页面读取失败 {e}")))
    }
    fn resolve(&mut self, _: Env, result: Self::Output) -> napi::Result<Buffer> {
        Ok(result.into())
    }
}
#[napi]
pub fn render_page(bytes: Buffer, number: u32, pages: u32) -> AsyncTask<PageTask> {
    AsyncTask::new(PageTask {
        bytes: bytes.to_vec(),
        number,
        pages,
    })
}
