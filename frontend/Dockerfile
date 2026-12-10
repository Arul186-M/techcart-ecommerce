FROM nginx:alpine

COPY index.html script.js style.css /usr/share/nginx/html/
COPY images/ /usr/share/nginx/html/images/
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
