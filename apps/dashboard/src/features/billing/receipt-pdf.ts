import pdfMake from 'pdfmake/build/pdfmake';
import fonts from 'pdfmake/build/vfs_fonts';

// Load the embedded Roboto fonts only when a paid receipt is requested.
pdfMake.addVirtualFileSystem(fonts);

export default pdfMake;
