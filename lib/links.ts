export const bareUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

export const githubPath = (url: string) => bareUrl(url).replace(/^github\.com\//, "");
